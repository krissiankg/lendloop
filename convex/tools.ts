import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { forbidden, notFound, requireAdmin, requireUser, badRequest } from "./lib/auth";
import { todayUtc } from "./lib/dates";
import { cleanText } from "./lib/validation";
import { enqueueNotification } from "./automation";
import { categoryValidator, conditionValidator } from "./schema";

export type Availability = "available" | "on_loan";

/** A tool is "on loan" while an approved loan has started and is not returned. */
async function availabilityOf(ctx: QueryCtx, toolId: Id<"tools">): Promise<Availability> {
  const today = todayUtc();
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();
  return loans.some((l) => l.status === "approved" && l.startDate <= today) ? "on_loan" : "available";
}

async function activeTools(ctx: QueryCtx, category?: Doc<"tools">["category"]) {
  const rows = category
    ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", category)).order("desc").take(200)
    : await ctx.db.query("tools").order("desc").take(200);
  return rows.filter((t) => t.removedAt === undefined);
}

/**
 * PUBLIC (no sign-in). Returns only name and category of available tools:
 * no owner, no description, no ids that could be joined with other data.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await activeTools(ctx);
    const result: { name: string; category: Doc<"tools">["category"] }[] = [];
    for (const t of tools) {
      if ((await availabilityOf(ctx, t._id)) === "available") {
        result.push({ name: t.name, category: t.category });
      }
    }
    return result;
  },
});

/** Signed-in board: every listing with its availability, filterable by category. */
export const list = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const me = await requireUser(ctx);
    const tools = await activeTools(ctx, category);
    return await Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get("users", t.ownerId);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          availability: await availabilityOf(ctx, t._id),
          // Only a first name and the trust badge are shown to other members.
          ownerName: owner?.name ?? "Neighbor",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: t.ownerId === me._id,
        };
      }),
    );
  },
});

export const myListings = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    return await Promise.all(
      tools
        .filter((t) => t.removedAt === undefined)
        .map(async (t) => ({ ...t, availability: await availabilityOf(ctx, t._id) })),
    );
  },
});

const toolFields = {
  name: v.string(),
  category: categoryValidator,
  condition: conditionValidator,
  description: v.string(),
};

function cleanToolInput(args: { name: string; description: string }) {
  return {
    name: cleanText(args.name, "Name", { min: 2, max: 60 }),
    description: cleanText(args.description, "Description", { min: 0, max: 280 }),
  };
}

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const { name, description } = cleanToolInput(args);
    return await ctx.db.insert("tools", {
      ownerId: me._id, // owner always comes from the session, never from args
      name,
      description,
      category: args.category,
      condition: args.condition,
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.removedAt !== undefined) notFound("Listing not found.");
    if (tool.ownerId !== me._id) forbidden("You can only edit your own listings.");
    const { name, description } = cleanToolInput(args);
    await ctx.db.patch("tools", toolId, { name, description, category: args.category, condition: args.condition });
  },
});

/** Owners delete their own listing (only when it is not out on loan). */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.removedAt !== undefined) notFound("Listing not found.");
    if (tool.ownerId !== me._id) forbidden("You can only delete your own listings.");
    const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).collect();
    if (loans.some((l) => l.status === "approved")) {
      badRequest("This tool has an approved loan. Mark it as returned before deleting it.");
    }
    await softRemove(ctx, tool, me._id);
  },
});

/** Admins can take down any listing (moderation). */
export const adminRemove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const admin = await requireAdmin(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.removedAt !== undefined) notFound("Listing not found.");
    await softRemove(ctx, tool, admin._id);
  },
});

/** Soft delete, and decline the pending requests so borrowers are not left waiting. */
async function softRemove(
  ctx: MutationCtx,
  tool: Doc<"tools">,
  by: Id<"users">,
) {
  await ctx.db.patch("tools", tool._id, { removedAt: Date.now(), removedBy: by });
  const pending = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", tool._id))
    .collect();
  for (const loan of pending.filter((l) => l.status === "pending")) {
    await ctx.db.patch("loans", loan._id, { status: "declined", decidedAt: Date.now() });
    await enqueueNotification(ctx, loan._id, "request.declined", loan.borrowerId);
  }
}
