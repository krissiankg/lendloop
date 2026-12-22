import { httpRouter } from "convex/server";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { env, httpAction, type ActionCtx } from "./_generated/server";
import { isIsoDay, todayUtc } from "./lib/dates";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verify } from "./lib/hmac";

/**
 * Endpoints called by n8n. Each one:
 *  1. reads the raw body (the signature covers the exact bytes),
 *  2. verifies HMAC + timestamp with N8N_TO_CONVEX_SECRET,
 *  3. validates the JSON shape before touching the database.
 * They live on the deployment's .convex.site domain.
 */

const http = httpRouter();

function json(status: number, data: unknown) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

type Handler = (ctx: ActionCtx, body: Record<string, unknown>) => Promise<Response>;

function signed(handler: Handler) {
  return httpAction(async (ctx, req) => {
    const secret = env.N8N_TO_CONVEX_SECRET;
    if (!secret) {
      console.error("N8N_TO_CONVEX_SECRET is not set: refusing n8n calls.");
      return json(503, { error: "integration not configured" });
    }
    const raw = await req.text();
    if (raw.length > 64_000) return json(413, { error: "body too large" });
    const check = await verify(secret, req.headers.get(TIMESTAMP_HEADER), req.headers.get(SIGNATURE_HEADER), raw);
    if (!check.ok) {
      // Do not tell the caller which part failed beyond a generic message.
      console.warn(`Rejected n8n call: ${check.reason}`);
      return json(401, { error: "invalid signature" });
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: "invalid JSON" });
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return json(400, { error: "expected a JSON object" });
    }
    try {
      return await handler(ctx, body as Record<string, unknown>);
    } catch (err) {
      console.error("n8n endpoint error", err);
      // Validator errors (e.g. a malformed id) end up here.
      return json(400, { error: "request rejected" });
    }
  });
}

const str = (v: unknown, max = 200) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

/** Daily workflow: which loans are overdue as of `asOf` (default: today, UTC)? */
http.route({
  path: "/n8n/overdue-loans",
  method: "POST",
  handler: signed(async (ctx, body) => {
    const asOf = body.asOf === undefined ? todayUtc() : str(body.asOf, 10);
    if (!asOf || !isIsoDay(asOf)) return json(400, { error: "asOf must be YYYY-MM-DD" });
    const loans = await ctx.runQuery(internal.automation.overdueLoans, { asOf });
    return json(200, { asOf, count: loans.length, loans });
  }),
});

/** Both workflows: report what was sent. Idempotent on `idempotencyKey`. */
http.route({
  path: "/n8n/activity",
  method: "POST",
  handler: signed(async (ctx, body) => {
    const idempotencyKey = str(body.idempotencyKey);
    const loanId = str(body.loanId, 64);
    const channel = str(body.channel, 40) ?? "unknown";
    const kind = body.kind;
    const status = body.status;
    if (!idempotencyKey || !loanId) return json(400, { error: "idempotencyKey and loanId are required" });
    if (kind !== "request_notification" && kind !== "overdue_reminder") return json(400, { error: "bad kind" });
    if (status !== "sent" && status !== "failed") return json(400, { error: "bad status" });
    const detail = typeof body.detail === "string" ? body.detail.slice(0, 300) : undefined;
    const result = await ctx.runMutation(internal.automation.recordActivity, {
      idempotencyKey,
      loanId: loanId as Id<"loans">,
      kind,
      status,
      channel,
      detail,
    });
    return json(result.result === "unknown_loan" ? 404 : 200, result);
  }),
});

/** Error workflow: make failed n8n executions visible in the admin panel. */
http.route({
  path: "/n8n/workflow-error",
  method: "POST",
  handler: signed(async (ctx, body) => {
    const executionId = str(body.executionId, 100);
    const workflowName = str(body.workflowName) ?? "unknown workflow";
    const message = str(body.message, 2000) ?? "no message";
    if (!executionId) return json(400, { error: "executionId is required" });
    const nodeName = str(body.nodeName) ?? undefined;
    const result = await ctx.runMutation(internal.automation.recordWorkflowError, {
      executionId,
      workflowName,
      nodeName,
      message,
    });
    return json(200, result);
  }),
});

export default http;
