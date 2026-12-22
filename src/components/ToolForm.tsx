"use client";

import { useState } from "react";
import { ErrorText } from "@/components/ui";
import { CATEGORIES, CONDITIONS, type Category, type Condition, errorMessage } from "@/lib/labels";

export type ToolInput = { name: string; category: Category; condition: Condition; description: string };

const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

export function ToolForm({
  initial = EMPTY,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: ToolInput;
  submitLabel: string;
  onSubmit: (input: ToolInput) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const [form, setForm] = useState<ToolInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof ToolInput>(key: K, value: ToolInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(form);
      if (initial === EMPTY) setForm(EMPTY);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3">
      <label>
        <span className="label">Name</span>
        <input className="input" required minLength={2} maxLength={60} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Cordless drill" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">Category</span>
          <select className="input" value={form.category} onChange={(e) => set("category", e.target.value as Category)}>
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
        <label>
          <span className="label">Condition</span>
          <select className="input" value={form.condition} onChange={(e) => set("condition", e.target.value as Condition)}>
            {CONDITIONS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
      </div>
      <label>
        <span className="label">Short description</span>
        <textarea className="input" rows={2} maxLength={280} value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="Comes with two batteries and a charger." />
      </label>
      <ErrorText message={error} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>{submitLabel}</button>
        {onCancel && <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}
