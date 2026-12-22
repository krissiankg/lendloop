// Smoke-test helper: a fake Convex HTTP API for exercising the n8n workflows
// without a Convex deployment. Verifies signatures with the app's own
// convex/lib/hmac.ts, and logs every call it receives.
//
//   N8N_TO_CONVEX_SECRET=... node n8n/dev/mock-convex.mjs
//   (then set CONVEX_SITE_URL=http://host.docker.internal:4010 for n8n)
//   POST /__fail with body "1" makes /n8n/activity answer 500 (to test the error workflow).
import http from "node:http";
import { fileURLToPath } from "node:url";

const { verify } = await import(fileURLToPath(new URL("../../convex/lib/hmac.ts", import.meta.url)));
const SECRET = process.env.N8N_TO_CONVEX_SECRET;
if (!SECRET) throw new Error("Set N8N_TO_CONVEX_SECRET");
const PORT = Number(process.env.PORT ?? 4010);
let failActivity = false;
const seen = new Set();

http
  .createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.url === "/__fail") {
      failActivity = raw === "1";
      return res.end("ok");
    }
    const check = await verify(SECRET, req.headers["x-lendloop-timestamp"] ?? null, req.headers["x-lendloop-signature"] ?? null, raw);
    if (!check.ok) {
      console.log(`401 ${req.url} (${check.reason})`);
      res.writeHead(401);
      return res.end('{"error":"invalid signature"}');
    }
    const body = JSON.parse(raw);
    console.log(`200 ${req.url}`, JSON.stringify(body));
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/n8n/overdue-loans") {
      return res.end(JSON.stringify({
        asOf: body.asOf,
        count: 2,
        loans: [
          { loanId: "loan_1", idempotencyKey: `overdue_reminder:loan_1:${body.asOf}`, toolName: "Ladder", endDate: "2026-12-19", daysOverdue: 3, borrower: { firstName: "Bob", email: "bob@example.com" } },
          { loanId: "loan_2", idempotencyKey: `overdue_reminder:loan_2:${body.asOf}`, toolName: "Tent", endDate: "2026-12-20", daysOverdue: 2, borrower: { firstName: "Eve", email: null } },
        ],
      }));
    }
    if (req.url === "/n8n/activity") {
      if (failActivity) {
        res.writeHead(500);
        return res.end('{"error":"simulated outage"}');
      }
      const duplicate = seen.has(body.idempotencyKey);
      seen.add(body.idempotencyKey);
      return res.end(JSON.stringify({ result: duplicate ? "duplicate" : "created" }));
    }
    if (req.url === "/n8n/workflow-error") return res.end('{"result":"created"}');
    res.writeHead(404);
    res.end("{}");
  })
  .listen(PORT, () => console.log(`mock Convex listening on :${PORT}`));
