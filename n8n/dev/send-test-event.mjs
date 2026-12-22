// Smoke-test helper: sends a request event to the n8n webhook exactly like
// Convex does (same signing code). Modes show that bad calls are refused.
//
//   CONVEX_TO_N8N_SECRET=... node n8n/dev/send-test-event.mjs [good|unsigned|badsecret|stale|tampered] [eventId]
import { fileURLToPath } from "node:url";

const { sign } = await import(fileURLToPath(new URL("../../convex/lib/hmac.ts", import.meta.url)));
const SECRET = process.env.CONVEX_TO_N8N_SECRET;
const URL_ = process.env.N8N_REQUEST_WEBHOOK_URL ?? "http://localhost:5678/webhook/lendloop-request-event";
const [mode = "good", eventId = `evt_${Date.now()}`] = process.argv.slice(2);
if (!SECRET) throw new Error("Set CONVEX_TO_N8N_SECRET");

const body = JSON.stringify({
  eventId,
  event: "request.created",
  occurredAt: new Date().toISOString(),
  loan: { id: "loan_demo", status: "pending", startDate: "2026-12-23", endDate: "2026-12-24" },
  toolName: "Ladder",
  recipient: { firstName: "Alice", email: "alice@example.com" },
  counterpartFirstName: "Bob",
});
const ts = String(Math.floor(Date.now() / 1000) - (mode === "stale" ? 900 : 0));
const signature = await sign(mode === "badsecret" ? "wrong-secret" : SECRET, ts, body);
const headers = { "Content-Type": "application/json" };
if (mode !== "unsigned") Object.assign(headers, { "X-LendLoop-Timestamp": ts, "X-LendLoop-Signature": signature });

const res = await fetch(URL_, { method: "POST", headers, body: mode === "tampered" ? body.replace("Ladder", "Laptop") : body });
console.log(`${mode}: HTTP ${res.status} ${await res.text()}`);
