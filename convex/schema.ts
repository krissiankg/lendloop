import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * LendLoop data model.
 *
 * Privacy notes:
 * - `users` keeps only what the app needs: a display name (first name) and an
 *   email address used for notifications. No phone, no address.
 * - Owner details never leave Convex through public (signed-out) queries.
 * - Dates of a loan are stored as ISO calendar days ("YYYY-MM-DD") so they
 *   compare as plain strings and carry no time-zone ambiguity.
 */

export const roleValidator = v.union(v.literal("admin"), v.literal("user"));

export const categoryValidator = v.union(
  v.literal("power_tools"),
  v.literal("hand_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("cleaning"),
  v.literal("other"),
);

export const conditionValidator = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);

export const loanStatusValidator = v.union(
  v.literal("pending"), // borrower asked, lender has not answered
  v.literal("approved"), // lender accepted; the tool is (or will be) out
  v.literal("declined"), // lender refused
  v.literal("cancelled"), // borrower withdrew a pending request
  v.literal("returned"), // lender confirmed the tool came back
);

export const notificationEventValidator = v.union(
  v.literal("request.created"),
  v.literal("request.approved"),
  v.literal("request.declined"),
  v.literal("request.cancelled"),
  v.literal("loan.returned"),
);

export default defineSchema({
  users: defineTable({
    // Stable id from the auth provider (Clerk), e.g. "https://clerk...|user_123".
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    // Roles are only ever changed by an internal mutation (CLI / dashboard),
    // never by a public function, so no client can promote itself.
    role: roleValidator,
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
    // Soft delete keeps loan history readable after a listing is removed.
    removedAt: v.optional(v.number()),
    removedBy: v.optional(v.id("users")),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    lenderId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatusValidator,
    message: v.optional(v.string()),
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool", ["toolId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_lender", ["lenderId"])
    .index("by_status_end", ["status", "endDate"]),

  /**
   * Outbox for Convex -> n8n webhooks. Every state change writes a row in the
   * same transaction as the change itself, then a scheduled action delivers
   * it with retries. The row id is the event id that n8n de-duplicates on.
   */
  notifications: defineTable({
    loanId: v.id("loans"),
    event: notificationEventValidator,
    recipientId: v.id("users"),
    status: v.union(
      v.literal("pending"),
      v.literal("delivered"),
      v.literal("failed"),
    ),
    attempts: v.number(),
    lastError: v.optional(v.string()),
    deliveredAt: v.optional(v.number()),
  })
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"]),

  /**
   * What n8n reports back (reminder sent, notification sent...). The unique
   * `idempotencyKey` makes every write-back safe to retry.
   */
  automationActivity: defineTable({
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    kind: v.union(
      v.literal("request_notification"),
      v.literal("overdue_reminder"),
    ),
    status: v.union(v.literal("sent"), v.literal("failed")),
    channel: v.string(),
    detail: v.optional(v.string()),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"]),

  /** Failed n8n executions reported by the error workflow (visible to admins). */
  workflowErrors: defineTable({
    executionId: v.string(),
    workflowName: v.string(),
    nodeName: v.optional(v.string()),
    message: v.string(),
  }).index("by_execution", ["executionId"]),
});
