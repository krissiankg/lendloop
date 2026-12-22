import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { daysBetween } from "./lib/dates";
import { sign, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./lib/hmac";

/* ------------------------------------------------------------------------ */
/* Convex -> n8n : request notifications (transactional outbox + retries)    */
/* ------------------------------------------------------------------------ */

const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 30_000; // 30 s, 1 min, 2 min, 4 min...
const REQUEST_TIMEOUT_MS = 10_000;

type NotificationEvent = Doc<"notifications">["event"];

/**
 * Called inside the same mutation that changes a loan. Because Convex
 * mutations are transactions, the outbox row exists if and only if the
 * state change was committed: no lost or phantom notifications.
 */
export async function enqueueNotification(
  ctx: MutationCtx,
  loanId: Id<"loans">,
  event: NotificationEvent,
  recipientId: Id<"users">,
) {
  const notificationId = await ctx.db.insert("notifications", {
    loanId,
    event,
    recipientId,
    status: "pending",
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.automation.deliverNotification, { notificationId });
  return notificationId;
}

/**
 * Builds the webhook body. Data minimization: n8n gets only what it needs to
 * write one message (recipient first name + email, tool name, dates,
 * counterpart first name). No user ids, no descriptions, no other members.
 */
export const notificationPayload = internalQuery({
  args: { notificationId: v.id("notifications") },
  handler: async (ctx, { notificationId }) => {
    const n = await ctx.db.get("notifications", notificationId);
    if (!n || n.status !== "pending") return null;
    const loan = await ctx.db.get("loans", n.loanId);
    if (!loan) return null;
    const [tool, recipient, lender, borrower] = await Promise.all([
      ctx.db.get("tools", loan.toolId),
      ctx.db.get("users", n.recipientId),
      ctx.db.get("users", loan.lenderId),
      ctx.db.get("users", loan.borrowerId),
    ]);
    const counterpart = n.recipientId === loan.lenderId ? borrower : lender;
    return {
      eventId: n._id, // idempotency key on the n8n side
      event: n.event,
      occurredAt: new Date(n._creationTime).toISOString(),
      loan: { id: loan._id, status: loan.status, startDate: loan.startDate, endDate: loan.endDate },
      toolName: tool?.name ?? "a tool",
      recipient: { firstName: recipient?.name ?? "Neighbor", email: recipient?.email ?? null },
      counterpartFirstName: counterpart?.name ?? "A neighbor",
    };
  },
});

export const deliverNotification = internalAction({
  args: { notificationId: v.id("notifications") },
  handler: async (ctx, { notificationId }) => {
    const payload = await ctx.runQuery(internal.automation.notificationPayload, { notificationId });
    if (!payload) return; // already delivered, failed for good, or loan gone

    const url = env.N8N_REQUEST_WEBHOOK_URL;
    const secret = env.CONVEX_TO_N8N_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.automation.markAttempt, {
        notificationId,
        ok: false,
        error: "N8N_REQUEST_WEBHOOK_URL or CONVEX_TO_N8N_SECRET is not set",
        retryable: false,
      });
      return;
    }

    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = await sign(secret, timestamp, body);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: signature,
        },
        body,
        signal: controller.signal,
      });
      if (res.ok) {
        await ctx.runMutation(internal.automation.markAttempt, { notificationId, ok: true });
      } else {
        // 4xx (except 408/429) means our request is wrong: retrying will not help.
        const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
        await ctx.runMutation(internal.automation.markAttempt, {
          notificationId,
          ok: false,
          error: `n8n answered HTTP ${res.status}`,
          retryable,
        });
      }
    } catch (err) {
      await ctx.runMutation(internal.automation.markAttempt, {
        notificationId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        retryable: true,
      });
    } finally {
      clearTimeout(timer);
    }
  },
});

export const markAttempt = internalMutation({
  args: {
    notificationId: v.id("notifications"),
    ok: v.boolean(),
    error: v.optional(v.string()),
    retryable: v.optional(v.boolean()),
  },
  handler: async (ctx, { notificationId, ok, error, retryable }) => {
    const n = await ctx.db.get("notifications", notificationId);
    if (!n || n.status !== "pending") return;
    const attempts = n.attempts + 1;
    if (ok) {
      await ctx.db.patch("notifications", notificationId, { status: "delivered", attempts, deliveredAt: Date.now(), lastError: undefined });
      return;
    }
    if (retryable && attempts < MAX_ATTEMPTS) {
      await ctx.db.patch("notifications", notificationId, { attempts, lastError: error });
      const delay = BASE_BACKOFF_MS * 2 ** (attempts - 1);
      await ctx.scheduler.runAfter(delay, internal.automation.deliverNotification, { notificationId });
    } else {
      // Never silent: failed rows show up on the admin "Automation health" panel.
      console.error(`Notification ${notificationId} failed after ${attempts} attempt(s): ${error}`);
      await ctx.db.patch("notifications", notificationId, { status: "failed", attempts, lastError: error });
    }
  },
});

/* ------------------------------------------------------------------------ */
/* n8n -> Convex : overdue loans + write-backs (called from http.ts)         */
/* ------------------------------------------------------------------------ */

export function reminderKey(loanId: Id<"loans">, asOf: string) {
  return `overdue_reminder:${loanId}:${asOf}`;
}

/**
 * Overdue = approved (tool is out), not returned, end date before `asOf`.
 * Loans that already got a successful reminder for `asOf` are skipped, so a
 * re-run of the daily workflow does not email anyone twice.
 */
export const overdueLoans = internalQuery({
  args: { asOf: v.string() },
  handler: async (ctx, { asOf }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", asOf))
      .take(500);
    const result = [];
    for (const loan of loans) {
      const key = reminderKey(loan._id, asOf);
      const already = await ctx.db
        .query("automationActivity")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", key))
        .unique();
      if (already?.status === "sent") continue;
      const [tool, borrower] = await Promise.all([ctx.db.get("tools", loan.toolId), ctx.db.get("users", loan.borrowerId)]);
      result.push({
        loanId: loan._id,
        idempotencyKey: key,
        toolName: tool?.name ?? "a tool",
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, asOf),
        borrower: { firstName: borrower?.name ?? "Neighbor", email: borrower?.email ?? null },
      });
    }
    return result;
  },
});

/**
 * Idempotent write-back. Same key twice -> one row. A later "sent" may
 * overwrite an earlier "failed" (a retry that succeeded), never the reverse.
 */
export const recordActivity = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    kind: v.union(v.literal("request_notification"), v.literal("overdue_reminder")),
    status: v.union(v.literal("sent"), v.literal("failed")),
    channel: v.string(),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const loan = await ctx.db.get("loans", args.loanId);
    if (!loan) return { result: "unknown_loan" as const };
    const existing = await ctx.db
      .query("automationActivity")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();
    if (existing) {
      if (existing.status === "failed" && args.status === "sent") {
        await ctx.db.patch("automationActivity", existing._id, { status: "sent", channel: args.channel, detail: args.detail });
        return { result: "updated" as const, id: existing._id };
      }
      return { result: "duplicate" as const, id: existing._id };
    }
    const id = await ctx.db.insert("automationActivity", args);
    return { result: "created" as const, id };
  },
});

export const recordWorkflowError = internalMutation({
  args: {
    executionId: v.string(),
    workflowName: v.string(),
    nodeName: v.optional(v.string()),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("workflowErrors")
      .withIndex("by_execution", (q) => q.eq("executionId", args.executionId))
      .unique();
    if (existing) return { result: "duplicate" as const };
    await ctx.db.insert("workflowErrors", { ...args, message: args.message.slice(0, 500) });
    return { result: "created" as const };
  },
});

/* ------------------------------------------------------------------------ */
/* Read side for the UI                                                      */
/* ------------------------------------------------------------------------ */

/** Latest automation events of a loan (caller must already be authorized). */
export async function loanActivity(ctx: QueryCtx, loanId: Id<"loans">) {
  const rows = await ctx.db
    .query("automationActivity")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(5);
  return rows.map((r) => ({ kind: r.kind, status: r.status, channel: r.channel, at: r._creationTime }));
}

/** Admin panel: anything that failed, so nothing fails silently. */
export const health = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const failedNotifications = await ctx.db
      .query("notifications")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(20);
    const pendingNotifications = await ctx.db
      .query("notifications")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(100);
    const workflowErrors = await ctx.db.query("workflowErrors").order("desc").take(20);
    return {
      pendingCount: pendingNotifications.length,
      failedNotifications: failedNotifications.map((n) => ({
        _id: n._id,
        event: n.event,
        attempts: n.attempts,
        lastError: n.lastError ?? null,
        at: n._creationTime,
      })),
      workflowErrors: workflowErrors.map((e) => ({
        _id: e._id,
        workflowName: e.workflowName,
        nodeName: e.nodeName ?? null,
        message: e.message,
        at: e._creationTime,
      })),
    };
  },
});
