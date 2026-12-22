"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import { ToolForm } from "@/components/ToolForm";
import { AvailabilityBadge, Empty, ErrorText, Loading, PageTitle } from "@/components/ui";
import { categoryLabel, conditionLabel, errorMessage } from "@/lib/labels";

export default function MyListingsPage() {
  const listings = useQuery(api.tools.myListings);
  const create = useMutation(api.tools.create);
  const [showForm, setShowForm] = useState(false);

  return (
    <>
      <PageTitle
        title="My listings"
        subtitle="Tools you lend to your neighbors."
        action={!showForm && <button className="btn-primary" onClick={() => setShowForm(true)}>+ List a tool</button>}
      />
      {showForm && (
        <div className="card mb-6 max-w-xl">
          <h2 className="mb-3 font-semibold">List a tool</h2>
          <ToolForm submitLabel="Publish" onSubmit={async (input) => { await create(input); setShowForm(false); }} onCancel={() => setShowForm(false)} />
        </div>
      )}
      {listings === undefined ? (
        <Loading />
      ) : listings.length === 0 ? (
        <Empty>You have not listed anything yet.</Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {listings.map((tool) => <Listing key={tool._id} tool={tool} />)}
        </ul>
      )}
    </>
  );
}

function Listing({ tool }: { tool: Doc<"tools"> & { availability: "available" | "on_loan" } }) {
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  if (editing) {
    return (
      <li className="card">
        <ToolForm
          initial={{ name: tool.name, category: tool.category, condition: tool.condition, description: tool.description }}
          submitLabel="Save"
          onSubmit={async (input) => { await update({ toolId: tool._id, ...input }); setEditing(false); }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  async function onDelete() {
    setError(null);
    try {
      await remove({ toolId: tool._id });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <li className="card">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{tool.name}</h3>
          <p className="text-xs text-stone-500">{categoryLabel(tool.category)} · {conditionLabel(tool.condition)}</p>
        </div>
        <AvailabilityBadge value={tool.availability} />
      </div>
      {tool.description && <p className="mt-2 text-sm text-stone-700">{tool.description}</p>}
      <div className="mt-3 flex gap-2">
        <button className="btn-ghost" onClick={() => setEditing(true)}>Edit</button>
        {confirming ? (
          <>
            <button className="btn-danger" onClick={onDelete}>Yes, delete</button>
            <button className="btn-ghost" onClick={() => setConfirming(false)}>Keep it</button>
          </>
        ) : (
          <button className="btn-danger" onClick={() => setConfirming(true)}>Delete</button>
        )}
      </div>
      <ErrorText message={error} />
    </li>
  );
}
