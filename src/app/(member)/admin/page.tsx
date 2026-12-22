"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { LoanCard } from "@/components/LoanCard";
import { AvailabilityBadge, Empty, ErrorText, Loading, PageTitle, TrustedBadge } from "@/components/ui";
import { categoryLabel, errorMessage, timeAgo } from "@/lib/labels";

const TABS = ["Loans", "Listings", "Members", "Automation health"] as const;
type Tab = (typeof TABS)[number];

export default function AdminPage() {
  const me = useQuery(api.users.me);
  const [tab, setTab] = useState<Tab>("Loans");

  if (me === undefined) return <Loading />;
  // UI guard only. Every admin query and mutation re-checks the role in Convex.
  if (me?.role !== "admin") return <Empty>This page is for admins.</Empty>;

  return (
    <>
      <PageTitle title="Admin" subtitle="Moderate listings, review loans and keep an eye on automations." />
      <div className="mb-6 flex gap-1 border-b border-stone-200">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-stone-600 hover:text-stone-900"}`}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "Loans" && <AllLoans />}
      {tab === "Listings" && <Listings />}
      {tab === "Members" && <Members />}
      {tab === "Automation health" && <Health />}
    </>
  );
}

function AllLoans() {
  const loans = useQuery(api.loans.listAll);
  if (loans === undefined) return <Loading />;
  if (loans.length === 0) return <Empty>No loans yet.</Empty>;
  return <ul className="grid gap-4 md:grid-cols-2">{loans.map((l) => <LoanCard key={l._id} loan={l} as="admin" />)}</ul>;
}

function Listings() {
  const tools = useQuery(api.tools.list, {});
  const adminRemove = useMutation(api.tools.adminRemove);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Id<"tools"> | null>(null);
  if (tools === undefined) return <Loading />;
  if (tools.length === 0) return <Empty>No listings.</Empty>;
  return (
    <>
      <ErrorText message={error} />
      <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white">
        {tools.map((t) => (
          <li key={t._id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{t.name}</p>
              <p className="text-xs text-stone-500">{categoryLabel(t.category)} · by {t.ownerName}</p>
            </div>
            <AvailabilityBadge value={t.availability} />
            {confirming === t._id ? (
              <button
                className="btn-danger"
                onClick={() => adminRemove({ toolId: t._id }).catch((e) => setError(errorMessage(e))).finally(() => setConfirming(null))}
              >
                Confirm removal
              </button>
            ) : (
              <button className="btn-danger" onClick={() => setConfirming(t._id)}>Remove</button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function Members() {
  const users = useQuery(api.users.listForAdmin);
  const setTrusted = useMutation(api.users.setTrustedLender);
  if (users === undefined) return <Loading />;
  return (
    <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white">
      {users.map((u) => (
        <li key={u._id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {u.name} {u.role === "admin" && <span className="text-xs text-stone-500">(admin)</span>}
            </p>
            <p className="text-xs text-stone-500">{u.email ?? "no email"}</p>
          </div>
          {u.trustedLender && <TrustedBadge />}
          <button className="btn-ghost" onClick={() => setTrusted({ userId: u._id, trusted: !u.trustedLender })}>
            {u.trustedLender ? "Remove Trusted Lender" : "Mark as Trusted Lender"}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Health() {
  const health = useQuery(api.automation.health);
  if (health === undefined) return <Loading />;
  return (
    <div className="grid gap-6">
      <p className="text-sm text-stone-600">
        Notifications waiting to be delivered (retrying): <strong>{health.pendingCount}</strong>
      </p>
      <section>
        <h2 className="mb-2 font-semibold">Notifications that could not reach n8n</h2>
        {health.failedNotifications.length === 0 ? <Empty>None. All good.</Empty> : (
          <ul className="grid gap-2">
            {health.failedNotifications.map((n) => (
              <li key={n._id} className="card text-sm">
                <strong>{n.event}</strong> · {n.attempts} attempt(s) · {timeAgo(n.at)}
                <p className="text-red-700">{n.lastError}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="mb-2 font-semibold">Failed n8n executions (error workflow)</h2>
        {health.workflowErrors.length === 0 ? <Empty>None reported.</Empty> : (
          <ul className="grid gap-2">
            {health.workflowErrors.map((e) => (
              <li key={e._id} className="card text-sm">
                <strong>{e.workflowName}</strong>{e.nodeName && ` · node “${e.nodeName}”`} · {timeAgo(e.at)}
                <p className="text-red-700">{e.message}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
