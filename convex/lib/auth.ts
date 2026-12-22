import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * Authorization helpers. Every public query/mutation that touches private
 * data starts with one of these, so access rules live in Convex (the server)
 * and the UI only mirrors them.
 */

type Ctx = QueryCtx | MutationCtx;

/** The signed-in user's row, or null when signed out / not yet synced. */
export async function getCurrentUser(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
}

export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const user = await getCurrentUser(ctx);
  if (!user) throw new ConvexError({ code: "UNAUTHENTICATED", message: "Please sign in." });
  return user;
}

export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") {
    throw new ConvexError({ code: "FORBIDDEN", message: "Admins only." });
  }
  return user;
}

export function forbidden(message = "You are not allowed to do this."): never {
  throw new ConvexError({ code: "FORBIDDEN", message });
}

export function notFound(message = "Not found."): never {
  throw new ConvexError({ code: "NOT_FOUND", message });
}

export function badRequest(message: string): never {
  throw new ConvexError({ code: "BAD_REQUEST", message });
}
