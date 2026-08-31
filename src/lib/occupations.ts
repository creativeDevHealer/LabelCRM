/**
 * Occupation slugs are stored in English in `profiles.occupation` (with the
 * free-text answer in `profiles.occupation_other` when the user picked
 * "other"). The UI must never render the raw slug — always resolve it to
 * the Hebrew label with `occupationLabel()`.
 */

/**
 * QA 31/08 §6 — the list started as three options, which meant almost every
 * signup fell through to "אחר" free text. The client supplied the categories
 * below; they are appended rather than substituted, so the three original
 * slugs keep resolving for every profile already stored.
 *
 * Two notes on what is deliberately NOT here:
 *
 *   - "ייעוץ עסקי" from the client's list is the existing `business-consultant`
 *     row. Adding it again would put two identical-looking choices in the
 *     dropdown and split the same industry across two slugs in reporting.
 *   - "אחר" stays, and stays last. The list is meant to reduce free text, not
 *     to force everyone into the nearest wrong box.
 *
 * Slugs are permanent once written to `profiles.occupation`. Labels can be
 * reworded freely; values cannot.
 */
export const OCCUPATION_OPTIONS = [
  { value: "lawyer", label: "עו׳ד" },
  { value: "insurance-agent", label: "סוכני ביטוח" },
  { value: "mortgage-advisor", label: "יועצי משכנתאות" },
  { value: "real-estate", label: "נדל״ן / תיווך" },
  { value: "software-development", label: "פיתוח תוכנה" },
  { value: "web-builder", label: "בונה אתרים" },
  { value: "business-automation", label: "אוטומציות עסקיות" },
  { value: "digital-agency", label: "סוכנויות דיגיטל" },
  { value: "marketing-advertising", label: "שיווק ופרסום" },
  { value: "social-media", label: "ניהול סושיאל מדיה" },
  { value: "graphic-design", label: "עיצוב גרפי / מיתוג" },
  { value: "business-consultant", label: "יועץ עסקי" },
  { value: "organizational-consultant", label: "יועצים ארגוניים" },
  { value: "business-coach", label: "מאמנים עסקיים / קואצ׳ינג" },
  { value: "recruitment", label: "חברות גיוס והשמה" },
  { value: "private-clinic", label: "קליניקות / טיפולים פרטיים" },
  { value: "cleaning-maintenance", label: "חברות ניקיון ותחזוקה" },
  { value: "construction-renovation", label: "חברות בנייה / שיפוצים" },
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
