import { cookies } from "next/headers";

import {
  INIT_LANDING_COOKIE,
  LATEST_LANDING_COOKIE,
} from "@/lib/tracking/landing-attribution";
import type { Attribution } from "@/lib/tracking/meta/attribution";

/**
 * Server-side counterpart to `utmsFromStoredLanding()`.
 *
 * The landing URL is stashed in a first-party cookie on first paint, so any
 * server action can recover the campaign a visitor arrived from — even several
 * navigations later, when the UTMs are long gone from the address bar.
 *
 * This is what lets pre-payment events (signup / onboarding completed) carry
 * attribution at all: there is no checkout session to read it from yet.
 *
 * Kept in a separate module from the browser helper because `next/headers` is
 * server-only and importing it from a client component breaks the build.
 */
export async function attributionFromCookies(): Promise<Attribution | null> {
  const jar = await cookies();

  const fbp = jar.get("_fbp")?.value;
  const fbc = jar.get("_fbc")?.value;

  // Last touch first, then first touch — the campaign that actually brought
  // them back is the more useful attribution.
  for (const name of [LATEST_LANDING_COOKIE, INIT_LANDING_COOKIE]) {
    const raw = jar.get(name)?.value;
    if (!raw) continue;

    let url: URL;
    try {
      url = new URL(decodeURIComponent(raw));
    } catch {
      continue; // not a URL — skip rather than throw inside a server action
    }

    const get = (k: string) => url.searchParams.get(k) ?? undefined;
    const attribution: Attribution = {
      utm_source: get("utm_source"),
      utm_medium: get("utm_medium"),
      utm_campaign: get("utm_campaign"),
      utm_ad: get("utm_ad"),
      utm_adset: get("utm_adset"),
      utm_term: get("utm_term"),
      utm_content: get("utm_content"),
      // Google Ads writes the keyword under either spelling depending on the
      // template the campaign was set up with.
      utm_keyword: get("utm_keyword") ?? get("keyword"),
      utm_device: get("utm_device") ?? get("device"),
      gclid: get("gclid"),
      fbclid: get("fbclid"),
      fbp,
      fbc,
      event_source_url: url.toString(),
    };

    if (attribution.utm_source || attribution.utm_medium || attribution.utm_campaign) {
      return attribution;
    }
  }

  // No campaign, but the Meta cookies alone are still worth forwarding — they
  // let Meta match the event to a click we never saw the UTMs for.
  if (fbp || fbc) return { fbp, fbc };
  return null;
}
