import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { sign, verify } from "./lib/hmac";
import schema from "./schema";
import { modules } from "./test.setup";

const C2N = "convex-to-n8n-test-secret";
const N2C = "n8n-to-convex-test-secret";
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function setup() {
  const t = convexTest(schema, modules);
  const as = (sub: string, name: string) =>
    t.withIdentity({ subject: sub, tokenIdentifier: `test|${sub}`, givenName: name, email: `${sub}@example.com` });
  const alice = as("alice", "Alice");
  const bob = as("bob", "Bob");
  await alice.mutation(api.users.store, {});
  await bob.mutation(api.users.store, {});
  const toolId = await alice.mutation(api.tools.create, {
    name: "Ladder", category: "hand_tools", condition: "good", description: "3 m",
  });
  return { t, alice, bob, toolId };
}

/** Sign a body the way the n8n workflows do. */
async function signedPost(t: ReturnType<typeof convexTest>, path: string, payload: unknown, opts: { secret?: string; ts?: number } = {}) {
  const body = JSON.stringify(payload);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const signature = await sign(opts.secret ?? N2C, ts, body);
  return await t.fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-LendLoop-Timestamp": ts, "X-LendLoop-Signature": signature },
    body,
  });
}

beforeEach(() => {
  vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook/lendloop-request-event");
  vi.stubEnv("CONVEX_TO_N8N_SECRET", C2N);
  vi.stubEnv("N8N_TO_CONVEX_SECRET", N2C);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("HMAC helper", () => {
  test("round trip, tampering and replay window", async () => {
    const now = Math.floor(Date.now() / 1000);
    const sig = await sign("s3cret", String(now), '{"a":1}');
    expect(await verify("s3cret", String(now), sig, '{"a":1}', now)).toEqual({ ok: true });
    expect((await verify("s3cret", String(now), sig, '{"a":2}', now)).ok).toBe(false); // body changed
    expect((await verify("other", String(now), sig, '{"a":1}', now)).ok).toBe(false); // wrong secret
    expect(await verify("s3cret", String(now), sig, '{"a":1}', now + 301)).toEqual({ ok: false, reason: "stale timestamp" });
  });
});

describe("Convex -> n8n request notifications", () => {
  test("a new request sends a signed, minimal payload to the lender", async () => {
    vi.useFakeTimers();
    const { t, bob, toolId } = await setup();
    const calls: { headers: Headers; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      calls.push({ headers: new Headers(init.headers), body: String(init.body) });
      return new Response("ok", { status: 200 });
    }));

    await bob.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(calls).toHaveLength(1);
    const { headers, body } = calls[0];
    const check = await verify(C2N, headers.get("X-LendLoop-Timestamp"), headers.get("X-LendLoop-Signature"), body);
    expect(check.ok).toBe(true);
    const payload = JSON.parse(body);
    expect(payload).toMatchObject({
      event: "request.created",
      toolName: "Ladder",
      recipient: { firstName: "Alice", email: "alice@example.com" },
      counterpartFirstName: "Bob",
    });
    // Data minimization: no user ids, tokens or tool description.
    expect(body).not.toMatch(/tokenIdentifier|test\||3 m|ownerId|borrowerId/);

    const rows = await t.run((ctx) => ctx.db.query("notifications").collect());
    expect(rows[0]).toMatchObject({ status: "delivered", attempts: 1 });
  });

  test("n8n down: retries with backoff, then marks the event failed (visible to admins)", async () => {
    vi.useFakeTimers();
    const { t, bob, toolId } = await setup();
    const fetchMock = vi.fn(async () => new Response("bad gateway", { status: 502 }));
    vi.stubGlobal("fetch", fetchMock);

    await bob.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    const [row] = await t.run((ctx) => ctx.db.query("notifications").collect());
    expect(row).toMatchObject({ status: "failed", attempts: 5, lastError: "n8n answered HTTP 502" });
  });

  test("a 4xx from n8n (e.g. bad signature) is not retried", async () => {
    vi.useFakeTimers();
    const { t, bob, toolId } = await setup();
    const fetchMock = vi.fn(async () => new Response("unauthorized", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await bob.mutation(api.loans.request, { toolId, startDate: day(1), endDate: day(2) });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("n8n -> Convex HTTP endpoints", () => {
  async function overdueLoan() {
    const ctx = await setup();
    // Insert an approved loan that ended 3 days ago (cannot be requested in the past via the API).
    const loanId = await ctx.t.run(async (db) => {
      const tool = (await db.db.get("tools", ctx.toolId))!;
      const bobUser = (await db.db.query("users").collect()).find((u) => u.name === "Bob")!;
      return await db.db.insert("loans", {
        toolId: tool._id, lenderId: tool.ownerId, borrowerId: bobUser._id,
        startDate: day(-6), endDate: day(-3), status: "approved",
      });
    });
    return { ...ctx, loanId };
  }

  test("unsigned, wrongly signed or stale calls are rejected with 401", async () => {
    const { t } = await setup();
    const unsigned = await t.fetch("/n8n/overdue-loans", { method: "POST", body: "{}" });
    expect(unsigned.status).toBe(401);
    expect((await signedPost(t, "/n8n/overdue-loans", {}, { secret: "wrong" })).status).toBe(401);
    expect((await signedPost(t, "/n8n/overdue-loans", {}, { ts: Math.floor(Date.now() / 1000) - 600 })).status).toBe(401);
  });

  test("overdue endpoint returns only what the reminder needs", async () => {
    const { t, loanId } = await overdueLoan();
    const res = await signedPost(t, "/n8n/overdue-loans", { asOf: day(0) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.count).toBe(1);
    expect(data.loans[0]).toEqual({
      loanId,
      idempotencyKey: `overdue_reminder:${loanId}:${day(0)}`,
      toolName: "Ladder",
      endDate: day(-3),
      daysOverdue: 3,
      borrower: { firstName: "Bob", email: "bob@example.com" },
    });
  });

  test("write-back is idempotent and a reminded loan is not returned again the same day", async () => {
    const { t, loanId, bob } = await overdueLoan();
    const key = `overdue_reminder:${loanId}:${day(0)}`;
    const report = { idempotencyKey: key, loanId, kind: "overdue_reminder", status: "sent", channel: "email" };

    const first = await (await signedPost(t, "/n8n/activity", report)).json();
    const second = await (await signedPost(t, "/n8n/activity", report)).json(); // n8n retry
    expect(first.result).toBe("created");
    expect(second.result).toBe("duplicate");
    expect(await t.run((ctx) => ctx.db.query("automationActivity").collect())).toHaveLength(1);

    const again = await (await signedPost(t, "/n8n/overdue-loans", { asOf: day(0) })).json();
    expect(again.count).toBe(0);

    // Bonus: the borrower sees the automation activity on the loan.
    const [mine] = await bob.query(api.loans.myRequests, {});
    expect(mine.overdue).toBe(true);
    expect(mine.activity[0]).toMatchObject({ kind: "overdue_reminder", status: "sent" });
  });

  test("a failed reminder can later be upgraded to sent, never the reverse", async () => {
    const { t, loanId } = await overdueLoan();
    const base = { idempotencyKey: "k1", loanId, kind: "overdue_reminder", channel: "email" };
    await signedPost(t, "/n8n/activity", { ...base, status: "failed" });
    expect((await (await signedPost(t, "/n8n/activity", { ...base, status: "sent" })).json()).result).toBe("updated");
    expect((await (await signedPost(t, "/n8n/activity", { ...base, status: "failed" })).json()).result).toBe("duplicate");
  });

  test("bad input is rejected with 400", async () => {
    const { t } = await setup();
    expect((await signedPost(t, "/n8n/overdue-loans", { asOf: "yesterday" })).status).toBe(400);
    expect((await signedPost(t, "/n8n/activity", { idempotencyKey: "k", loanId: "nope", kind: "x", status: "sent" })).status).toBe(400);
    expect((await signedPost(t, "/n8n/activity", { idempotencyKey: "k", loanId: "not-an-id", kind: "overdue_reminder", status: "sent" })).status).toBe(400);
  });

  test("error workflow reports are stored once per execution", async () => {
    const { t } = await setup();
    const err = { executionId: "42", workflowName: "LendLoop - Overdue reminders", nodeName: "Send reminder", message: "SMTP timeout" };
    await signedPost(t, "/n8n/workflow-error", err);
    await signedPost(t, "/n8n/workflow-error", err);
    expect(await t.run((ctx) => ctx.db.query("workflowErrors").collect())).toHaveLength(1);
  });
});
