import { badRequest } from "./auth";

/** Trim and length-check user text before it is stored. */
export function cleanText(value: string, field: string, { min = 1, max }: { min?: number; max: number }): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length < min) badRequest(`${field} is required.`);
  if (trimmed.length > max) badRequest(`${field} must be at most ${max} characters.`);
  return trimmed;
}
