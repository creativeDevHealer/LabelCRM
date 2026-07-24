/**
 * Shared attribution types for Meta tracking.
 *
 * `Attribution` is the browser-captured context (UTMs + Meta click/browser
 * cookies) persisted on a checkout session at "proceed to pay" and read back
 * server-side when the payment is confirmed — including much later, from the
 * renewal cron, where no browser is present. See brief guideline #5.
 */

/** Marketing + Meta match keys captured in the browser. All optional. */
export type Attribution = {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_ad?: string;
  utm_adset?: string;
  lead_id?: string;
  /** Meta browser id cookie (_fbp). */
  fbp?: string;
  /** Meta click id cookie (_fbc), or derived from the fbclid query param. */
  fbc?: string;
  /** Raw fbclid query param, if present. */
  fbclid?: string;
  /** Landing URL the context was captured on. */
  event_source_url?: string;
};

/** Raw (un-hashed) identity + request signals assembled for a CAPI event. */
export type MetaUserData = {
  email?: string | null;
  phone?: string | null;
  /** Stable external id (we use the Supabase user id, hashed before send). */
  externalId?: string | null;
  clientIpAddress?: string | null;
  clientUserAgent?: string | null;
  fbp?: string | null;
  fbc?: string | null;
};

/** Narrow an unknown jsonb blob (e.g. `sync_payload.attribution`) to Attribution. */
export function asAttribution(value: unknown): Attribution | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const pick = (k: string): string | undefined =>
    typeof v[k] === "string" && (v[k] as string).length > 0
      ? (v[k] as string)
      : undefined;
  const out: Attribution = {
    utm_source: pick("utm_source"),
    utm_medium: pick("utm_medium"),
    utm_campaign: pick("utm_campaign"),
    utm_ad: pick("utm_ad"),
    utm_adset: pick("utm_adset"),
    lead_id: pick("lead_id"),
    fbp: pick("fbp"),
    fbc: pick("fbc"),
    fbclid: pick("fbclid"),
    event_source_url: pick("event_source_url"),
  };
  // Drop entirely-empty objects so callers can treat null as "no attribution".
  return Object.values(out).some(Boolean) ? out : null;
}
