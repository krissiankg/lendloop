"use client";

import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import { ErrorText, StatusBadge } from "@/components/ui";
import { errorMessage, formatDay, timeAgo } from "@/lib/labels";

export type LoanView = FunctionReturnType<typeof api.loans.myRequests>[number];

const ACTIVITY_TEXT = {
  overdue_reminder: { sent: "Reminder sent", failed: "Reminder failed" },
  request_notification: { sent: "Notification sent", failed: "Notification failed" },
} as const;

/** One loan, seen as the borrower, the lender, or an admin (read-only). */
export function LoanCard({ loan, as }: { loan: LoanView; as: "borrower" | "lender" | "admin" }) {
  const approve = useMutation(api.loans.approve);
  const decline = useMutation(api.loans.decline);
  const cancel = useMutation(api.loans.cancel);
  const markReturned = useMutation(api.loans.markReturned);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const who =
    as === "borrower" ? `from ${loan.lenderName}` : as === "lender" ? `for ${loan.borrowerName}` : `${loan.borrowerName} ← ${loan.lenderName}`;

  return (
    <li className="card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">
            {loan.toolName} <span className="font-normal text-stone-500">{who}</span>
          </h3>
          <p className="text-sm text-stone-600">
            {formatDay(loan.startDate)} → {formatDay(loan.endDate)}
          </p>
        </div>
        <StatusBadge status={loan.status} overdue={loan.overdue} />
      </div>
      {loan.message && <p className="mt-2 text-sm italic text-stone-600">“{loan.message}”</p>}

      {loan.activity.length > 0 && (
        <ul className="mt-3 space-y-0.5 border-t border-stone-100 pt-2 text-xs text-stone-500">
          {loan.activity.map((a, i) => (
            <li key={i}>
              <span className={a.status === "failed" ? "text-red-600" : ""}>{ACTIVITY_TEXT[a.kind][a.status]}</span>{" "}
              {timeAgo(a.at)} · {a.channel}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {as === "lender" && loan.status === "pending" && (
          <>
            <button className="btn-primary" disabled={busy} onClick={() => run(() => approve({ loanId: loan._id }))}>Approve</button>
            <button className="btn-ghost" disabled={busy} onClick={() => run(() => decline({ loanId: loan._id }))}>Decline</button>
          </>
        )}
        {as === "lender" && loan.status === "approved" && (
          <button className="btn-primary" disabled={busy} onClick={() => run(() => markReturned({ loanId: loan._id }))}>
            Mark as returned
          </button>
        )}
        {as === "borrower" && loan.status === "pending" && (
          <button className="btn-ghost" disabled={busy} onClick={() => run(() => cancel({ loanId: loan._id }))}>Cancel request</button>
        )}
      </div>
      <ErrorText message={error} />
    </li>
  );
}
