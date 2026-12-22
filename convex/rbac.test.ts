import { convexTest } from "convex-test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import * as users from "./users";
import { modules } from "./test.setup";

/** Days relative to today, as YYYY-MM-DD. */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function setup() {
  const t = convexTest(schema, modules);
  const as = (sub: string, name: string) =>
    t.withIdentity({ subject: sub, tokenIdentifier: `test|${sub}`, givenName: name, email: `${sub}@example.com` });
  const alice = as("alice", "Alice"); // lender
  const bob = as("bob", "Bob"); // borrower
  const carol = as("carol", "Carol"); // unrelated user
  const admin = as("admin", "Ada");
  for (const u of [alice, bob, carol, admin]) await u.mutation(api.users.store, {});
  await t.mutation(internal.users.setRole, { email: "admin@example.com", role: "admin" });
  const drillId = await alice.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "18V, two batteries",
  });
  return { t, alice, bob, carol, admin, drillId };
}

beforeEach(() => {
  // No n8n in unit tests: deliveries fail fast and are recorded, never thrown.
  vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "");
  vi.stubEnv("CONVEX_TO_N8N_SECRET", "");
});

describe("public page", () => {
  test("shows only name and category, no owner details", async () => {
    const { t } = await setup();
    const list = await t.query(api.tools.listPublic, {});
    expect(list).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
  });

  test("signed-out callers cannot read the member board", async () => {
    const { t } = await setup();
    await expect(t.query(api.tools.list, {})).rejects.toThrow(/sign in/i);
  });
});

describe("listings: owner-only edits", () => {
  test("another user cannot edit or delete my listing", async () => {
    const { carol, drillId } = await setup();
    const edit = { toolId: drillId, name: "Mine now", category: "garden", condition: "worn", description: "" } as const;
    await expect(carol.mutation(api.tools.update, edit)).rejects.toThrow(/own listings/);
    await expect(carol.mutation(api.tools.remove, { toolId: drillId })).rejects.toThrow(/own listings/);
  });

  test("owner can edit; input is trimmed and length-checked", async () => {
    const { alice, drillId } = await setup();
    await alice.mutation(api.tools.update, {
      toolId: drillId, name: "  Drill   v2 ", category: "power_tools", condition: "fair", description: "ok",
    });
    const [mine] = await alice.query(api.tools.myListings, {});
    expect(mine.name).toBe("Drill v2");
    await expect(
      alice.mutation(api.tools.update, { toolId: drillId, name: "x".repeat(61), category: "power_tools", condition: "fair", description: "" }),
    ).rejects.toThrow(/at most 60/);
  });

  test("only admins can moderate listings of others", async () => {
    const { carol, admin, drillId, t } = await setup();
    await expect(carol.mutation(api.tools.adminRemove, { toolId: drillId })).rejects.toThrow(/Admins only/);
    await admin.mutation(api.tools.adminRemove, { toolId: drillId });
    expect(await t.query(api.tools.listPublic, {})).toEqual([]);
  });
});

describe("loans: only the people involved can act", () => {
  test("full happy path: request, approve, return", async () => {
    const { alice, bob, drillId, t } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId: drillId, startDate: day(0), endDate: day(2) });
    expect((await alice.query(api.loans.incoming, {}))[0].status).toBe("pending");

    await alice.mutation(api.loans.approve, { loanId });
    const board = await bob.query(api.tools.list, {});
    expect(board[0].availability).toBe("on_loan");
    expect(await t.query(api.tools.listPublic, {})).toEqual([]); // not available any more

    await expect(alice.mutation(api.tools.remove, { toolId: drillId })).rejects.toThrow(/approved loan/);
    await alice.mutation(api.loans.markReturned, { loanId });
    expect((await bob.query(api.loans.myRequests, {}))[0].status).toBe("returned");
  });

  test("borrower cannot approve their own request; outsiders cannot touch it", async () => {
    const { bob, carol, drillId } = await setup();
    const loanId = await bob.mutation(api.loans.request, { toolId: drillId, startDate: day(1), endDate: day(2) });
    await expect(bob.mutation(api.loans.approve, { loanId })).rejects.toThrow(/owner/);
    await expect(carol.mutation(api.loans.decline, { loanId })).rejects.toThrow(/owner/);
    await expect(carol.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/borrower/);
    await expect(carol.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/owner/);
  });

  test("business rules: no self-borrowing, no overlaps, valid dates", async () => {
    const { alice, bob, carol, drillId } = await setup();
    await expect(alice.mutation(api.loans.request, { toolId: drillId, startDate: day(1), endDate: day(2) })).rejects.toThrow(/own tool/);
    await expect(bob.mutation(api.loans.request, { toolId: drillId, startDate: day(-3), endDate: day(2) })).rejects.toThrow(/past/);
    await expect(bob.mutation(api.loans.request, { toolId: drillId, startDate: day(3), endDate: day(1) })).rejects.toThrow(/before/);
    await expect(bob.mutation(api.loans.request, { toolId: drillId, startDate: "2026-02-30", endDate: day(1) })).rejects.toThrow(/YYYY-MM-DD/);

    const first = await bob.mutation(api.loans.request, { toolId: drillId, startDate: day(1), endDate: day(4) });
    await alice.mutation(api.loans.approve, { loanId: first });
    await expect(carol.mutation(api.loans.request, { toolId: drillId, startDate: day(3), endDate: day(5) })).rejects.toThrow(/booked/);
  });

  test("admins see all loans, users do not", async () => {
    const { bob, carol, admin, drillId } = await setup();
    await bob.mutation(api.loans.request, { toolId: drillId, startDate: day(1), endDate: day(2) });
    await expect(carol.query(api.loans.listAll, {})).rejects.toThrow(/Admins only/);
    expect(await admin.query(api.loans.listAll, {})).toHaveLength(1);
  });
});

describe("roles", () => {
  test("role changes are not reachable from a client (setRole is internal)", async () => {
    // Convex refuses client calls to internal functions. convex-test does not
    // simulate that boundary, so we assert the registration itself.
    const fn = users.setRole as unknown as { isInternal?: boolean; isPublic?: boolean };
    expect(fn.isInternal).toBe(true);
    expect(fn.isPublic).toBeFalsy();
    // And no public mutation accepts a role argument.
    for (const [name, f] of Object.entries(users)) {
      const reg = f as { isPublic?: boolean; exportArgs?: () => string };
      if (reg.isPublic && reg.exportArgs) expect(reg.exportArgs(), name).not.toContain('"role"');
    }
  });

  test("only admins can grant Trusted Lender", async () => {
    const { alice, carol, admin } = await setup();
    const aliceId = (await alice.query(api.users.me, {}))!._id;
    await expect(carol.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true })).rejects.toThrow(/Admins only/);
    await admin.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true });
    expect((await alice.query(api.users.me, {}))?.trustedLender).toBe(true);
  });
});
