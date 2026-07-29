/**
 * Browser-side Meta Pixel helpers. Imported only by client components.
 *
 * `window.fbq` is injected by the base pixel (components/tracking/MetaPixel).
 * Every call is a guarded no-op when the pixel isn't loaded, so nothing here
 * throws in SSR, tests, or when tracking is disabled.
 */

import type { Attribution } from "./attribution";
import { utmsFromStoredLanding } from "@/lib/tracking/landing-attribution";

type Fbq = ((...args: unknown[]) => void) & { queue?: unknown[] };

declare global {
  interface Window {
    fbq?: Fbq;
  }
}

function fbq(): Fbq | null {
  if (typeof window === "undefined") return null;
  return window.fbq ?? null;
}

/** Fire a standard/custom Meta event with dedup `eventID`. No-op if unloaded. */
export function trackMeta(
  eventName: string,
  params?: Record<string, unknown>,
  eventID?: string,
): void {
  const q = fbq();
  if (!q) return;
  q("track", eventName, params ?? {}, eventID ? { eventID } : undefined);
}

function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie.match(
    new RegExp("(?:^|; )" + name.replace(/([.$?*|{}()[\]\\/+^])/g, "\\$1") + "=([^;]*)"),
  );
  return match ? decodeURIComponent(match[1]) : undefined;
}

/**
 * Assemble the browser attribution context: Meta cookies (_fbp/_fbc) plus UTM +
 * fbclid + lead_id from the current URL. If _fbc isn't set yet but fbclid is in
 * the URL, synthesize the fbc value in Meta's documented format.
 */
export function captureAttribution(): Attribution {
  const url =
    typeof window !== "undefined"
      ? new URL(window.location.href)
      : null;
  const q = (k: string): string | undefined => url?.searchParams.get(k) ?? undefined;

  const fbclid = q("fbclid");
  let fbc = readCookie("_fbc");
  if (!fbc && fbclid) {
    // Meta's fbc format: fb.<subdomainIndex>.<creationTime>.<fbclid>
    fbc = `fb.1.${Date.now()}.${fbclid}`;
  }

  // This runs at checkout, several navigations after the campaign click, so
  // the current URL almost never still carries the UTMs. Fall back to the
  // landing URL stashed on first paint (see lib/tracking/landing-attribution).
  const stored = utmsFromStoredLanding();

  const attribution: Attribution = {
    utm_source: q("utm_source") ?? stored.utm_source,
    utm_medium: q("utm_medium") ?? stored.utm_medium,
    utm_campaign: q("utm_campaign") ?? stored.utm_campaign,
    utm_ad: q("utm_ad") ?? stored.utm_ad,
    utm_adset: q("utm_adset") ?? stored.utm_adset,
    lead_id: q("lead_id") ?? q("lead"),
    fbp: readCookie("_fbp"),
    fbc,
    fbclid,
    // Meta matches this against the URL the click landed on, so prefer the
    // remembered landing URL over the checkout page we happen to be on.
    event_source_url:
      stored.landing_url ??
      (typeof window !== "undefined" ? window.location.href : undefined),
  };

  // Strip undefined so the persisted blob stays compact.
  return Object.fromEntries(
    Object.entries(attribution).filter(([, v]) => v != null && v !== ""),
  ) as Attribution;
}
