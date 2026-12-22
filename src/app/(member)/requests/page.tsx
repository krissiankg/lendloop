"use client";

import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { LoanCard } from "@/components/LoanCard";
import { Empty, Loading, PageTitle } from "@/components/ui";

export default function MyRequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  return (
    <>
      <PageTitle title="My requests" subtitle="Tools you asked to borrow, and where each request stands." />
      {loans === undefined ? <Loading /> : loans.length === 0 ? (
        <Empty>No requests yet. Find something on the board.</Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">{loans.map((l) => <LoanCard key={l._id} loan={l} as="borrower" />)}</ul>
      )}
    </>
  );
}
