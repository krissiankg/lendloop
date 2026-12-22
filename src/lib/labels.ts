import type { Doc } from "@convex/_generated/dataModel";

export type Category = Doc<"tools">["category"];
export type Condition = Doc<"tools">["condition"];
export type LoanStatus = Doc<"loans">["status"];

export const CATEGORIES: { value: Category; label: string }[] = [
  { value: "power_tools", label: "Power tools" },
  { value: "hand_tools", label: "Hand tools" },
  { value: "garden", label: "Garden" },
  { value: "kitchen", label: "Kitchen" },
  { value: "camping", label: "Camping" },
  { value: "cleaning", label: "Cleaning" },
  { value: "other", label: "Other" },
];

export const CONDITIONS: { value: Condition; label: string }[] = [
  { value: "new", label: "Like new" },
  { value: "good", label: "Good" },
  { value: "fair", label: "Fair" },
  { value: "worn", label: "Well used" },
];

export const categoryLabel = (c: Category) => CATEGORIES.find((x) => x.value === c)?.label ?? c;
export const conditionLabel = (c: Condition) => CONDITIONS.find((x) => x.value === c)?.label ?? c;

/** Friendly text from a ConvexError ({ code, message }) or any error. */
export function errorMessage(err: unknown): string {
  const data = (err as { data?: { message?: string } })?.data;
  if (data?.message) return data.message;
  return "Something went wrong. Please try again.";
}

export function timeAgo(ms: number): string {
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  if (days <= 0) {
    const hours = Math.floor((Date.now() - ms) / 3_600_000);
    return hours <= 0 ? "just now" : `${hours} hour${hours > 1 ? "s" : ""} ago`;
  }
  return `${days} day${days > 1 ? "s" : ""} ago`;
}

export function formatDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
