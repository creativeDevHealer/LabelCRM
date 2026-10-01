/**
 * The Google account a user signed in with, from their session claims — or
 * null for email/password users.
 *
 * Sign-in with Google is a SEPARATE Google project with identity scopes only
 * (docs/google-oauth-demo-video.md §B2), so it never connects the calendar by
 * itself. This is used to make that connect one step: the address becomes the
 * consent screen's `login_hint`, and onboarding can name the account.
 */
export function googleSignInEmail(
  claims: Record<string, unknown> | null | undefined,
): string | null {
  const app = (claims?.app_metadata ?? {}) as {
    provider?: unknown;
    providers?: unknown;
  };
  const viaGoogle =
    app.provider === "google" ||
    (Array.isArray(app.providers) && app.providers.includes("google"));
  const email = typeof claims?.email === "string" ? claims.email.trim() : "";
  return viaGoogle && email ? email : null;
}
