/**
 * Occupation slugs are stored in English in `profiles.occupation` (with the
 * free-text answer in `profiles.occupation_other` when the user picked
 * "other"). The UI must never render the raw slug — always resolve it to
 * the Hebrew label with `occupationLabel()`.
 */

export const OCCUPATION_OPTIONS = [
  { value: "lawyer", label: "עו׳ד" },
  { value: "business-consultant", label: "יועץ עסקי" },
  { value: "web-builder", label: "בונה אתרים" },
  { value: "other", label: "אחר ( רשום תחום עיסוק )" },
] as const;

/** Resolve a stored occupation slug to its display label. Falls back to the
 *  raw value for unknown slugs so legacy/imported data still shows something. */
export function occupationLabel(
  occupation: string | null | undefined,
  occupationOther?: string | null,
): string {
  const slug = occupation?.trim();
  if (!slug) return "";
  if (slug === "other") return occupationOther?.trim() ?? "";
  return (
    OCCUPATION_OPTIONS.find((o) => o.value === slug)?.label ?? slug
  );
}
