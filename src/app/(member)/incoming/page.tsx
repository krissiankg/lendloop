"use client";

import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { LoanCard } from "@/components/LoanCard";
import { Empty, Loading, PageTitle } from "@/components/ui";

export default function IncomingRequestsPage() {
  const loans = useQuery(api.loans.incoming);
  const pending = loans?.filter((l) => l.status === "pending") ?? [];
  const others = loans?.filter((l) => l.status !== "pending") ?? [];
  return (
    <>
      <PageTitle title="Incoming requests" subtitle="Neighbors who want to borrow your tools." />
      {loans === undefined ? <Loading /> : loans.length === 0 ? (
        <Empty>Nobody has asked for your tools yet.</Empty>
      ) : (
        <>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Waiting for you ({pending.length})</h2>
          {pending.length === 0 ? <p className="mb-6 text-sm text-stone-500">All caught up.</p> : (
            <ul className="mb-8 grid gap-4 md:grid-cols-2">{pending.map((l) => <LoanCard key={l._id} loan={l} as="lender" />)}</ul>
          )}
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">History</h2>
          <ul className="grid gap-4 md:grid-cols-2">{others.map((l) => <LoanCard key={l._id} loan={l} as="lender" />)}</ul>
        </>
      )}
    </>
  );
}
