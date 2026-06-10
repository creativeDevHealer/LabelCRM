import { createClient } from "@supabase/supabase-js";

/**
 * Spec 11.3 — server-only admin client used for auth admin calls
 * (invite by email, generate confirm link, etc.) that the public
 * anon-key client can't perform.
 *
 * Requires the `SUPABASE_SERVICE_ROLE_KEY` env var. NEVER use this in
 * Client Components or expose the returned client to the browser —
 * the service role key bypasses RLS entirely.
 *
 * Returns `null` when the env var isn't set. Callers should detect
 * that case and surface a clear "ops setup needed" message rather
 * than calling unsafe methods through a broken client.
 */
export function tryCreateAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
