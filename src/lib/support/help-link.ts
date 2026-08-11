/**
 * Support ("עזרה") link — the Monday form the Label team collects requests in.
 *
 * The form pre-fills the requester's phone and email from the query string so
 * the team can identify who wrote in without asking. Both are appended to the
 * URL the client supplied:
 *
 *   https://wkf.ms/4cl9xfU?phone=&email=
 *
 * Overridable via `NEXT_PUBLIC_SUPPORT_FORM_URL` so the form can be swapped
 * without a code change. It is a public env var because the sidebar that builds
 * the link is a Client Component.
 *
 * Client-safe — no server imports.
 */

const DEFAULT_FORM_URL = "https://wkf.ms/4cl9xfU";

/**
 * Build the support URL with the user's contact details attached.
 *
 * Values are percent-encoded rather than interpolated raw. That matters most
 * for the phone: an Israeli number carries a leading `+`, which is decoded as a
 * SPACE inside a query string, so `+972501234567` would reach Monday as
 * ` 972501234567` and no longer match the customer's record.
 *
 * Empty fields are still sent as empty keys, matching the shape the client
 * gave us, so the form always receives the parameters it expects.
 */
export function buildHelpUrl(phone: string, email: string): string {
  const base =
    process.env.NEXT_PUBLIC_SUPPORT_FORM_URL?.trim() || DEFAULT_FORM_URL;
  const params = new URLSearchParams({
    phone: phone.trim(),
    email: email.trim(),
  });
  // The base may already carry its own query (a Monday board id, say), so the
  // separator is chosen rather than assumed.
  return `${base}${base.includes("?") ? "&" : "?"}${params.toString()}`;
}
