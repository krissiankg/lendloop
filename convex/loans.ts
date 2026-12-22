import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { enqueueNotification, loanActivity } from "./automation";
import { badRequest, forbidden, notFound, requireAdmin, requireUser } from "./lib/auth";
import { isIsoDay, rangesOverlap, todayUtc } from "./lib/dates";

const MAX_LOAN_DAYS = 30;

/** Shape returned to the UI. Each side sees only the other's first name. */
async function present(ctx: QueryCtx, loan: Doc<"loans">) {
  const [tool, lender, borrower] = await Promise.all([
    ctx.db.get("tools", loan.toolId),
    ctx.db.get("users", loan.lenderId),
    ctx.db.get("users", loan.borrowerId),
  ]);
  return {
    _id: loan._id,
    status: loan.status,
    startDate: loan.startDate,
    endDate: loan.endDate,
    message: loan.message ?? null,
    overdue: loan.status === "approved" && loan.endDate < todayUtc(),
    toolName: tool?.name ?? "Removed tool",
    toolRemoved: !tool || tool.removedAt !== undefined,
    lenderName: lender?.name ?? "Neighbor",
    borrowerName: borrower?.name ?? "Neighbor",
    activity: await loanActivity(ctx, loan._id),
  };
}

/* ------------------------------- reads ---------------------------------- */

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(loans.map((l) => present(ctx, l)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_lender", (q) => q.eq("lenderId", me._id))
      .order("desc")
      .take(100);
    return await Promise.all(loans.map((l) => present(ctx, l)));
  },
});

export const listAll = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(200);
    return await Promise.all(loans.map((l) => present(ctx, l)));
  },
});

/* ------------------------------- writes --------------------------------- */

export const request = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
    message: v.optional(v.string()),
  },
  handler: async (ctx, { toolId, startDate, endDate, message }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.removedAt !== undefined) notFound("This tool is no longer listed.");
    if (tool.ownerId === me._id) badRequest("You cannot borrow your own tool.");

    if (!isIsoDay(startDate) || !isIsoDay(endDate)) badRequest("Dates must be YYYY-MM-DD.");
    if (startDate < todayUtc()) badRequest("The start date is in the past.");
    if (endDate < startDate) badRequest("The end date is before the start date.");
    const days = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1;
    if (days > MAX_LOAN_DAYS) badRequest(`A loan can last at most ${MAX_LOAN_DAYS} days.`);

    const existing = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", toolId))
      .collect();
    if (existing.some((l) => l.borrowerId === me._id && l.status === "pending")) {
      badRequest("You already have a pending request for this tool.");
    }
    if (existing.some((l) => l.status === "approved" && rangesOverlap(l.startDate, l.endDate, startDate, endDate))) {
      badRequest("The tool is already booked for some of these dates.");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      lenderId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "pending",
      message: message?.trim().slice(0, 280) || undefined,
    });
    await enqueueNotification(ctx, loanId, "request.created", tool.ownerId);
    return loanId;
  },
});

async function loadLoan(ctx: MutationCtx, loanId: Id<"loans">) {
  const loan = await ctx.db.get("loans", loanId);
  if (!loan) notFound("Request not found.");
  return loan;
}

/** Only the owner of the tool (the lender) can answer a request. */
export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== me._id) forbidden("Only the tool's owner can approve this request.");
    if (loan.status !== "pending") badRequest(`This request is already ${loan.status}.`);

    const others = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", loan.toolId))
      .collect();
    if (others.some((l) => l.status === "approved" && rangesOverlap(l.startDate, l.endDate, loan.startDate, loan.endDate))) {
      badRequest("Another approved loan overlaps these dates.");
    }
    await ctx.db.patch("loans", loanId, { status: "approved", decidedAt: Date.now() });
    await enqueueNotification(ctx, loanId, "request.approved", loan.borrowerId);
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== me._id) forbidden("Only the tool's owner can decline this request.");
    if (loan.status !== "pending") badRequest(`This request is already ${loan.status}.`);
    await ctx.db.patch("loans", loanId, { status: "declined", decidedAt: Date.now() });
    await enqueueNotification(ctx, loanId, "request.declined", loan.borrowerId);
  },
});

/** The borrower can withdraw a request that has not been answered yet. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.borrowerId !== me._id) forbidden("Only the borrower can cancel this request.");
    if (loan.status !== "pending") badRequest(`This request is already ${loan.status}.`);
    await ctx.db.patch("loans", loanId, { status: "cancelled", decidedAt: Date.now() });
    await enqueueNotification(ctx, loanId, "request.cancelled", loan.lenderId);
  },
});

/** The lender confirms the tool came back (they are the one who can check). */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadLoan(ctx, loanId);
    if (loan.lenderId !== me._id) forbidden("Only the tool's owner can mark it as returned.");
    if (loan.status !== "approved") badRequest("Only an approved loan can be marked as returned.");
    await ctx.db.patch("loans", loanId, { status: "returned", returnedAt: Date.now() });
    await enqueueNotification(ctx, loanId, "loan.returned", loan.borrowerId);
  },
});
