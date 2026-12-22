import type { ReactNode } from "react";
import type { LoanStatus } from "@/lib/labels";

export function PageTitle({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-stone-600">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-stone-300 p-6 text-center text-stone-500">{children}</p>;
}

export function Loading() {
  return <p className="text-stone-500">Loading…</p>;
}

export function ErrorText({ message }: { message: string | null }) {
  return message ? <p className="mt-2 text-sm text-red-700" role="alert">{message}</p> : null;
}

export function AvailabilityBadge({ value }: { value: "available" | "on_loan" }) {
  return value === "available" ? (
    <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">Available</span>
  ) : (
    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">On loan</span>
  );
}

const STATUS_STYLE: Record<LoanStatus, string> = {
  pending: "bg-sky-50 text-sky-700",
  approved: "bg-brand-50 text-brand-700",
  declined: "bg-stone-100 text-stone-600",
  cancelled: "bg-stone-100 text-stone-600",
  returned: "bg-violet-50 text-violet-700",
};

export function StatusBadge({ status, overdue }: { status: LoanStatus; overdue?: boolean }) {
  if (overdue) return <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">Overdue</span>;
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[status]}`}>{status}</span>;
}

export function TrustedBadge() {
  return (
    <span title="Marked as Trusted Lender by an admin" className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
      ★ Trusted Lender
    </span>
  );
}
