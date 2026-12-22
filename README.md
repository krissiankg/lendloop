# LendLoop

**Borrow what you need. Lend what you don't.**

A neighborhood tool-lending board: neighbors list tools, request to borrow them for a date range, and get automated notifications and overdue reminders handled by n8n.

Stack: **Next.js 16 (App Router) · Clerk · Convex · n8n · TypeScript**.

---

## Contents

1. [What it does](#what-it-does)
2. [Architecture](#architecture)
3. [Local setup](#local-setup)
4. [Environment variables](#environment-variables)
5. [Roles and access control](#roles-and-access-control)
6. [Automation with n8n](#automation-with-n8n)
7. [Security and data-minimization decisions](#security-and-data-minimization-decisions)
8. [Tests](#tests)
9. [What I would change for production](#what-i-would-change-for-production)

---

## What it does

| Who | Can |
| --- | --- |
| Anyone (signed out) | See the tagline and a read-only list of **available** tools: **name and category only**. Button "Sign in to lend or borrow" (Clerk). |
| Signed-in user | Browse all tools with availability, filter by category · list / edit / delete **their own** tools · request a tool for a date range · approve or decline requests **on their own tools** · mark their tool as returned · cancel their own pending request. Views: *All tools*, *My listings*, *My requests*, *Incoming requests*. |
| Admin | Everything above, plus: remove **any** listing, view **all** loans, mark a member as **Trusted Lender**, and see the **Automation health** panel (failed deliveries and failed n8n runs). |

Loan life cycle:

```
pending ──approve──▶ approved ──mark returned──▶ returned
   │                    (overdue when endDate < today)
   ├──decline──▶ declined
   └──cancel───▶ cancelled   (borrower withdraws)
```

Each loan card shows its recent automation activity, e.g. *"Reminder sent 2 days ago · mock-log"* (bonus).

## Architecture

```
          Browser (Next.js App Router, React client components)
             │  Clerk session ──► JWT (aud "convex")
             ▼
   ┌───────────────────────── Convex ─────────────────────────┐
   │ queries / mutations (every one checks auth + role)       │
   │   tools.ts  loans.ts  users.ts                           │
   │        │ same transaction                                │
   │        ▼                                                 │
   │  notifications (outbox) ──scheduler──► deliverNotification│──HMAC-signed POST──► n8n  "Request notification"
   │                                         retries + backoff │                       verify → ack 202 → dedupe
   │                                                          │                       → message → send (mock)
   │  http.ts  (HTTP actions, verify HMAC)  ◄──signed POST────│──────────────────────── report back
   │   POST /n8n/overdue-loans   ◄────────────────────────────│──── n8n "Overdue reminders" (daily 08:00 UTC)
   │   POST /n8n/activity        (idempotent write-back)      │
   │   POST /n8n/workflow-error  ◄────────────────────────────│──── n8n "Error handler" (any failed run)
   └──────────────────────────────────────────────────────────┘
```

Folder map:

```
convex/
  schema.ts          tables, indexes, enums
  auth.config.ts     trusts JWTs from the Clerk instance
  convex.config.ts   declares the deployment's env vars (typed, deploy fails if a required one is missing)
  lib/auth.ts        getCurrentUser / requireUser / requireAdmin
  lib/hmac.ts        sign + verify (Web Crypto, constant-time compare, 5-min replay window)
  users.ts           user sync from the JWT, Trusted Lender, internal setRole
  tools.ts           listings (public list, board, my listings, CRUD, admin removal)
  loans.ts           requests and loan transitions
  automation.ts      outbox delivery, overdue query, idempotent write-backs, admin health
  http.ts            the three endpoints n8n calls
  *.test.ts          convex-test suites
src/
  proxy.ts           Clerk middleware (redirects signed-out users away from member pages)
  app/page.tsx       public page
  app/(member)/...   board, listings, requests, incoming, admin
  components/        Header, LoanCard, ToolForm, small UI pieces
n8n/
  workflows/*.json   exported workflows (no secrets inside)
  dev/               smoke-test helpers (fake Convex API, signed test event)
docker-compose.yml   self-hosted n8n + one-shot workflow import
```

Why this shape:

- **Convex is the only place with business rules and access checks.** The UI hides buttons for convenience, but every query/mutation re-checks who is calling. `src/proxy.ts` only improves UX.
- **Transactional outbox** for outgoing webhooks: a loan change and its notification row are written in the same Convex mutation (a transaction), so a notification can never be lost or sent for a change that did not commit. Delivery happens in a scheduled action with retries.
- **n8n owns the "how to notify"** (channel, wording, schedule). Convex owns the data and decides *what* happened.

## Local setup

Prerequisites: Node.js 20.9+ (22 recommended), Docker, a free Clerk account, a free Convex account, and a way to expose n8n publicly while developing (e.g. `cloudflared tunnel --url http://localhost:5678` or ngrok), because the Convex cloud deployment has to reach your n8n webhook.

### 1. App + Convex

```bash
npm install
npx convex dev          # creates the dev deployment, writes CONVEX_DEPLOYMENT + NEXT_PUBLIC_CONVEX_URL to .env.local, regenerates convex/_generated
```

Keep `npx convex dev` running (it pushes functions on save).

### 2. Clerk

1. Create an application in the Clerk dashboard.
2. Activate the **Convex integration** (Clerk dashboard > Integrations > Convex). This makes Clerk issue tokens with audience `convex`.
3. Add the `email` and `given_name` claims to the session token (Clerk dashboard > Sessions > Customize session token), keeping the `aud` claim the integration added:
   ```json
   {
     "aud": "convex",
     "email": "{{user.primary_email_address}}",
     "given_name": "{{user.first_name}}"
   }
   ```
   The integration alone does not send the email. Without it, notifications have no address and `users:setRole` (which looks users up by email) cannot find the account. A user who signed in before this change gets the email on the next page load once their token refreshes (about a minute).
4. Copy the publishable and secret keys into `.env.local` (see `.env.example`).
5. Tell Convex which issuer to trust:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
```

### 3. Run the app

```bash
npm run dev            # open http://localhost:3000 (not 127.0.0.1: Clerk's development instance stays stuck loading there)
```

Sign in once, then make yourself admin (roles can only be changed from the CLI/dashboard, never from the browser):

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

### 4. n8n

```bash
cp n8n/.env.example n8n/.env      # fill in: N8N_ENCRYPTION_KEY, both secrets, CONVEX_SITE_URL, WEBHOOK_URL
openssl rand -hex 32              # run 3 times: encryption key + one secret per direction
docker compose up -d n8n
docker compose run --rm n8n-import   # imports the 3 workflows from n8n/workflows/
```

Open http://localhost:5678, create the owner account, then **publish (activate)** the three workflows. The error handler is already wired as the *Error workflow* of the other two (Workflow settings).

Point Convex at n8n and share the secrets (same values as in `n8n/.env`):

```bash
npx convex env set N8N_REQUEST_WEBHOOK_URL https://<your-tunnel>/webhook/lendloop-request-event
npx convex env set CONVEX_TO_N8N_SECRET <secret-1>
npx convex env set N8N_TO_CONVEX_SECRET <secret-2>
```

### 5. Try the whole loop

1. User A lists a tool. User B (another browser profile) requests it. → n8n execution "Request notification" logs a mock message to A, and B's request shows *"Notification sent just now"*.
2. A approves → B is notified. A marks it returned → B is notified.
3. Overdue reminders: open "LendLoop - Overdue reminders" and click **Execute workflow** (manual trigger) instead of waiting for 08:00 UTC. Any approved loan whose end date has passed gets a reminder and shows *"Reminder sent …"*. Running it again the same day sends nothing new.
4. Failure path: stop the tunnel or set a wrong `CONVEX_SITE_URL` in n8n, trigger an event, and watch the admin **Automation health** tab (Convex side) and the n8n *Executions* list (n8n side).

Without Convex you can still exercise the n8n side with the helpers in `n8n/dev/` (see [Tests](#tests)).

## Environment variables

| Where | Name | Purpose |
| --- | --- | --- |
| `.env.local` (Next.js) | `NEXT_PUBLIC_CONVEX_URL`, `CONVEX_DEPLOYMENT` | Written by `npx convex dev`. |
| `.env.local` | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk keys. |
| Convex deployment (`npx convex env set`) | `CLERK_JWT_ISSUER_DOMAIN` | Clerk Frontend API URL; Convex only trusts JWTs from it. Required. |
| Convex | `N8N_REQUEST_WEBHOOK_URL` | n8n webhook for request events. |
| Convex | `CONVEX_TO_N8N_SECRET` | HMAC key for Convex → n8n calls. |
| Convex | `N8N_TO_CONVEX_SECRET` | HMAC key for n8n → Convex calls. |
| `n8n/.env` (container) | `N8N_ENCRYPTION_KEY` | Encrypts n8n's stored credentials. |
| `n8n/.env` | `CONVEX_TO_N8N_SECRET`, `N8N_TO_CONVEX_SECRET` | Same values as above. |
| `n8n/.env` | `CONVEX_SITE_URL` | `https://<deployment>.convex.site` (HTTP actions). |
| `n8n/.env` | `WEBHOOK_URL` | Public base URL of n8n (tunnel/domain). |

`.env*` files are git-ignored (only the `.example` files are committed). If an n8n variable is missing, the workflows fail loudly; if a Convex one is missing, outgoing events are marked failed (visible to admins) and incoming n8n calls get `503`.

## Roles and access control

- Two roles, `user` (default) and `admin`, stored on the Convex `users` row. A new user is always created as `user` by `users.store`, which reads identity only from the **verified JWT** (`ctx.auth.getUserIdentity()`), never from arguments.
- Role changes go through `users.setRole`, an **internal** mutation: it cannot be called from a browser, only from the CLI or Convex dashboard. No public function accepts a `role` argument (a test asserts this).
- Every public function starts with `requireUser` or `requireAdmin` (`convex/lib/auth.ts`), then checks ownership on the document it loaded:
  - edit/delete a listing → `tool.ownerId === me`
  - approve / decline / mark returned → `loan.lenderId === me`
  - cancel → `loan.borrowerId === me`
  - remove any listing, list all loans, Trusted Lender, health panel → `role === "admin"`
- The owner/lender/borrower ids are always taken from the session or from the stored document, never from the client.
- Business rules are enforced in the same mutations: no borrowing your own tool, no past start dates, max 30 days, no overlap with an approved loan (checked again at approval time), one pending request per tool per borrower, valid state transitions only.
- Errors are `ConvexError({ code, message })` with friendly messages; the UI shows `message` only.

## Automation with n8n

Three workflows are exported in `n8n/workflows/`:

| Workflow | Trigger | Steps |
| --- | --- | --- |
| **LendLoop - Request notification** | Webhook `POST /webhook/lendloop-request-event` (raw body) | Verify HMAC → invalid: respond **401** and stop · valid: respond **202** → *Remove Duplicates* on `eventId` (across executions) → build the message from minimal fields → send (mock: logged) → sign and report `sent`/`failed` to `POST /n8n/activity`. |
| **LendLoop - Overdue reminders** | Schedule, daily 08:00 UTC (+ manual trigger for testing) | Sign request → `POST /n8n/overdue-loans` → one item per loan → send reminder (mock) → sign and write each status to `POST /n8n/activity`. |
| **LendLoop - Error handler** | Error Trigger (set as *Error workflow* of the two above) | Describe the failure (workflow, node, message, execution id) → sign → `POST /n8n/workflow-error` → stored in Convex and shown on the admin *Automation health* tab. |

### Signing (both directions)

- Header `X-LendLoop-Timestamp`: Unix seconds. Header `X-LendLoop-Signature`: `sha256=<hex HMAC-SHA256 of "${timestamp}.${rawBody}">`.
- Receivers verify over the **exact raw bytes** (n8n webhook uses the *Raw Body* option), with a constant-time comparison (`crypto.subtle.verify` in Convex, `crypto.timingSafeEqual` in n8n), and reject timestamps older than 5 minutes (replay window).
- One secret per direction, so a leaked n8n-side key cannot forge events *to* n8n and vice versa.
- All Convex endpoints n8n calls are `POST` with a JSON body, so the same signing scheme covers them.

### Secrets

Secrets live only in environment variables: the Convex deployment env, and the n8n container env read as `$env.X` inside Code nodes. The exported JSON contains only `$env` references (checked with `grep`). Real channels (SMTP, Slack, Discord) would be added as **n8n credentials**, which n8n encrypts with `N8N_ENCRYPTION_KEY` and never exports.

### Idempotency

- **Convex → n8n**: every event carries `eventId` (the outbox row id). Convex may resend it (retry after a timeout); n8n's *Remove Duplicates* node drops events it already processed.
- **n8n → Convex**: write-backs carry an `idempotencyKey`, looked up by index before insert inside one mutation (Convex mutations are serializable transactions, so two racing retries cannot both insert). Keys: `request_notification:<eventId>` and `overdue_reminder:<loanId>:<YYYY-MM-DD>`. A later `sent` can upgrade an earlier `failed`, never the reverse.
- The overdue query skips loans that already have a `sent` reminder for that day, so re-running the daily job (or n8n retrying it) never sends a second reminder.

### Retries and failure visibility

| Failure | Handling |
| --- | --- |
| n8n down / 5xx / timeout (10 s) when Convex sends an event | Up to 5 attempts with exponential backoff (30 s, 1, 2, 4 min). Then the outbox row becomes `failed`, is logged, and appears on the admin *Automation health* tab. 4xx (bad signature, bad request) is not retried. |
| Convex unreachable from n8n | Each HTTP Request node retries 3 times (5 s apart). Then the run fails → Error handler workflow → stored in Convex (`workflowErrors`) and visible in the admin panel and in n8n *Executions*. |
| Sending one reminder fails | Recorded per loan as `failed` with a reason (e.g. "borrower has no email address"); the other loans still go out. |
| Bad signature / stale request | 401 on both sides, logged with the reason server-side, generic message to the caller. |

## Security and data-minimization decisions

- **Public page leaks nothing personal**: `tools.listPublic` returns `{ name, category }` only, no ids, no owner, no description.
- **Members see first names only** of other members (plus the Trusted Lender badge). Emails are visible to admins only, for moderation.
- **We store the minimum**: Clerk subject, first name, email. No phone, no address, no full profile. Names and text are trimmed and length-limited server-side.
- **Webhook payloads carry only what the message needs**: recipient first name + email, the other person's first name, tool name, dates, status, event id. No user ids, tokens or descriptions (asserted in a test). The overdue endpoint returns the same kind of minimal record.
- n8n reads secrets via `$env`; this needs `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, which also lets *any* workflow on that instance read env vars. That is acceptable for an instance dedicated to LendLoop and editable only by its owner; see production notes for the stricter option.
- n8n is bound to `127.0.0.1` in `docker-compose.yml`; expose it only through a TLS tunnel or reverse proxy.
- Soft delete of listings keeps loan history consistent; pending requests on a removed tool are declined and the borrower is notified.
- Convex HTTP endpoints cap the body size (64 KB) and validate every field before touching the database.

## Tests

```bash
npm test          # 21 Convex tests (convex-test + vitest), no accounts needed
npm run typecheck
npm run lint
npm run build
```

`convex/rbac.test.ts` covers: public list shape, signed-out access refused, owner-only edit/delete, admin-only moderation and Trusted Lender, lender-only approve/decline/return, borrower-only cancel, business rules (own tool, past dates, invalid dates, overlaps), `setRole` not reachable from clients.

`convex/automation.test.ts` covers: HMAC round trip / tampering / wrong key / stale timestamp; a new request sends a signed, minimal payload; 5 retries then `failed` when n8n is down; no retry on 4xx; 401 for unsigned/wrong/stale calls; overdue endpoint shape; idempotent write-back and no second reminder the same day; failed→sent upgrade only; bad input → 400; error reports stored once.

The n8n workflows were run on a real n8n 2.50 instance against `n8n/dev/mock-convex.mjs` (which verifies signatures with the app's own `convex/lib/hmac.ts`): a signed event was accepted (202) and reported back; unsigned, wrong-key, stale and tampered events got 401; a replayed `eventId` produced no second notification; the scheduled workflow fetched two overdue loans and wrote back one `sent` and one `failed`; with the write-back endpoint returning 500, n8n retried 3 times and the error workflow reported the failure. To repeat it:

```bash
N8N_TO_CONVEX_SECRET=<secret-2> node n8n/dev/mock-convex.mjs              # then point CONVEX_SITE_URL in n8n/.env at this mock (port 4010)
CONVEX_TO_N8N_SECRET=<secret-1> node n8n/dev/send-test-event.mjs good      # also: unsigned | badsecret | stale | tampered
```

### Manual check with real accounts

On a real Clerk development instance and a real Convex dev deployment, in a browser, I checked: the public page (read-only list), sign-in, creating and editing a listing, the category filter, the *My listings*, *My requests* and *Incoming requests* views, the admin page refused to a plain user and shown (all four tabs) after `users:setRole`, and a borrow request sent from a second account (shown as *Pending*).

Not yet checked with real accounts: approving, declining and returning a loan in the browser (covered only by the Convex tests above), and the n8n workflows against the real Convex deployment (only against the mock).

## What I would change for production

- **Real channels**: replace the mock nodes by Send Email (SMTP/Resend) or Slack with n8n credentials; add per-user notification preferences and unsubscribe.
- **Secrets**: use an external secrets store (n8n external secrets / Vault / AWS Secrets Manager) instead of `$env`, turn `N8N_BLOCK_ENV_ACCESS_IN_NODE` back on, and rotate the HMAC keys with a short overlap (accept two keys during rotation).
- **n8n hardening**: queue mode with Redis and workers, Postgres instead of SQLite, task runners in external mode, TLS reverse proxy, IP allowlist on the webhook, SSO for editors, alerts from the error workflow to Slack/PagerDuty.
- **Reliability**: replace the hand-written backoff with `@convex-dev/workpool` or `@convex-dev/action-retrier`, add an admin "retry" button for failed outbox rows, and a Convex cron that alerts when rows stay pending too long.
- **Time**: availability and "overdue" are computed with `Date.now()` inside queries, which Convex caches; at day change a cached result can be stale until data changes. In production I would store a status flag updated by a daily Convex cron, and handle user time zones explicitly.
- **Data**: retention policy (purge activity and execution logs after N days; n8n pruning is already set to 14 days), audit log of admin actions, pagination on large lists, rate limiting on request creation (`@convex-dev/rate-limiter`), and abuse reporting.
- **Identity**: sync users from Clerk webhooks (also on deletion, to erase data), and optionally manage roles in Clerk with organization roles.
- **Observability**: Sentry for the Next.js app, log streaming from Convex to Datadog, dashboards on outbox and workflow-error counts; CI running lint, typecheck, tests and `convex codegen` checks.
- **Product**: photos, pickup notes, lender calendar view, reviews after return.

---

LLM assistance was used to write parts of this code, as the brief allows. All design choices above are documented so they can be reviewed and discussed.
