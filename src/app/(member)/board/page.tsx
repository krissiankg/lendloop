"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { AvailabilityBadge, Empty, ErrorText, Loading, PageTitle, TrustedBadge } from "@/components/ui";
import { CATEGORIES, type Category, categoryLabel, conditionLabel, errorMessage } from "@/lib/labels";

export default function BoardPage() {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.list, category ? { category } : {});

  return (
    <>
      <PageTitle title="All tools" subtitle="Everything your neighbors are lending, with live availability." />
      <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Filter by category">
        <FilterChip active={category === ""} onClick={() => setCategory("")}>All</FilterChip>
        {CATEGORIES.map((c) => (
          <FilterChip key={c.value} active={category === c.value} onClick={() => setCategory(c.value)}>
            {c.label}
          </FilterChip>
        ))}
      </div>

      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>No tools in this category yet.</Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {tools.map((tool) => (
            <li key={tool._id} className="card">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{tool.name}</h3>
                  <p className="text-xs text-stone-500">
                    {categoryLabel(tool.category)} · {conditionLabel(tool.condition)}
                  </p>
                </div>
                <AvailabilityBadge value={tool.availability} />
              </div>
              {tool.description && <p className="mt-2 text-sm text-stone-700">{tool.description}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-stone-600">
                <span>Lent by {tool.isMine ? "you" : tool.ownerName}</span>
                {tool.ownerTrusted && <TrustedBadge />}
              </div>
              {!tool.isMine && <RequestForm toolId={tool._id} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3 py-1 text-sm ${active ? "border-brand-600 bg-brand-600 text-white" : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"}`}
    >
      {children}
    </button>
  );
}

const isoToday = () => new Date().toISOString().slice(0, 10);

function RequestForm({ toolId }: { toolId: Id<"tools"> }) {
  const request = useMutation(api.loans.request);
  const [open, setOpen] = useState(false);
  const [startDate, setStart] = useState(isoToday());
  const [endDate, setEnd] = useState(isoToday());
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  if (sent) return <p className="mt-3 text-sm text-brand-700">Request sent. You will see the answer in “My requests”.</p>;
  if (!open)
    return (
      <button className="btn-ghost mt-3" onClick={() => setOpen(true)}>
        Request to borrow
      </button>
    );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await request({ toolId, startDate, endDate, message: message || undefined });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 rounded-lg bg-stone-50 p-3">
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">From</span>
          <input type="date" className="input" min={isoToday()} value={startDate} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label>
          <span className="label">Until</span>
          <input type="date" className="input" min={startDate} value={endDate} onChange={(e) => setEnd(e.target.value)} required />
        </label>
      </div>
      <label>
        <span className="label">Note to the lender (optional)</span>
        <input className="input" maxLength={280} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="What is it for?" />
      </label>
      <ErrorText message={error} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>Send request</button>
        <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
