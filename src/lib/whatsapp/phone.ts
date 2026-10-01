/**
 * TypeScript twin of the SQL `public.normalise_il_phone()` (migration
 * 20260901130000) — canonical bare-international digits, the form
 * `whatsapp_chats.phone` stores ("972501234567").
 *
 * The inbox matches chats to contacts in SQL through the generated
 * `contacts.phone_normalised` column. The assistant needs the same answer for a
 * number typed in chat ("050-123-4567", "+972 50…"), so the rule is repeated
 * here and pinned by tests against the SQL cases. Keep the two in step.
 *
 * Client-safe: pure, no imports.
 */
export function normaliseIlPhone(raw: string | null | undefined): string | null {
  let d = (raw ?? "").replace(/[^0-9]/g, "");
  // International access prefix, if the user typed one.
  if (d.startsWith("00")) d = d.slice(2);
  if (d === "") return null;
  // National form: 0XXXXXXXXX → 972XXXXXXXXX
  if (d.startsWith("0")) return `972${d.slice(1)}`;
  if (d.startsWith("972")) return d;
  // Bare 9-digit subscriber number, no leading zero.
  if (d.length === 9) return `972${d}`;
  return d;
}
