import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCurrentUser, notFound, requireAdmin } from "./lib/auth";
import { roleValidator } from "./schema";

/**
 * Called by the client right after sign-in. Creates or refreshes the user's
 * row from the verified JWT. Role and trusted flag are never taken from the
 * client: a new user is always a plain "user".
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not signed in");

    // Data minimization: keep a first name for display and the email for
    // notifications. Nothing else from the identity provider is stored.
    const name = (identity.givenName ?? identity.name ?? "Neighbor").split(" ")[0].slice(0, 40);
    const email = identity.email;

    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      if (existing.name !== name || existing.email !== email) {
        await ctx.db.patch("users", existing._id, { name, email });
      }
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: "user",
      trustedLender: false,
    });
  },
});

/** The current user's own profile (role drives which menus the UI shows). */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return { _id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender };
  },
});

/** Admin: list members, to grant or revoke the "Trusted Lender" badge. */
export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").order("desc").take(500);
    return users.map((u) => ({
      _id: u._id,
      name: u.name,
      email: u.email ?? null,
      role: u.role,
      trustedLender: u.trustedLender,
    }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const target = await ctx.db.get("users", userId);
    if (!target) notFound("User not found.");
    await ctx.db.patch("users", userId, { trustedLender: trusted });
  },
});

/**
 * Role changes are deliberately NOT reachable from the browser. Run from the
 * CLI or Convex dashboard:
 *   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
 */
export const setRole = internalMutation({
  args: { email: v.string(), role: roleValidator },
  handler: async (ctx, { email, role }) => {
    const users = await ctx.db.query("users").collect();
    const target = users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (!target) throw new Error(`No user with email ${email}. Sign in once first.`);
    await ctx.db.patch("users", target._id, { role });
    return { userId: target._id, role };
  },
});
