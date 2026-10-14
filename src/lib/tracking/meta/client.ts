/**
 * Browser-side Meta Pixel helpers. Imported only by client components.
 *
 * `window.fbq` is injected by the base pixel (components/tracking/MetaPixel).
 * Every call is a guarded no-op when the pixel isn't loaded, so nothing here
 * throws in SSR, tests, or when tracking is disabled.
 */

import type { Attribution } from "./attribution";
import { META_PIXEL_ID } from "./config";
import { ContentType, eventId, META_CURRENCY } from "./constants";
import { utmsFromStoredLanding } from "@/lib/tracking/landing-attribution";

type Fbq = ((...args: unknown[]) => void) & { queue?: unknown[] };

declare global {
  interface Window {
    fbq?: Fbq;
    /** Calls made before the base pixel ran; MetaPixel replays them. */
    __metaPending?: unknown[][];
  }
}

function fbq(): Fbq | null {
  if (typeof window === "undefined") return null;
  return window.fbq ?? null;
}

/**
 * Fire a standard/custom Meta event with dedup `eventID`.
 *
 * The base pixel loads `afterInteractive`, i.e. after hydration — so an event
 * fired from a mount effect on a hard page load (ViewContent on a direct
 * /signup visit, CompleteRegistration after a redirect) runs BEFORE `fbq`
 * exists. Those used to be dropped silently; now they wait in
 * `__metaPending` and MetaPixel replays them right after `init`. A stub `fbq`
 * can't be used instead: the base snippet bails out when `fbq` is already set,
 * and would then never load the SDK or call `init`.
 */
export function trackMeta(
  eventName: string,
  params?: Record<string, unknown>,
  eventID?: string,
): void {
  if (typeof window === "undefined" || !META_PIXEL_ID) return;
  const args: unknown[] = [
    "track",
    eventName,
    params ?? {},
    ...(eventID ? [{ eventID }] : []),
  ];
  const q = fbq();
  if (q) q(...args);
  else (window.__metaPending ??= []).push(args);
}

/** Browser half of InitiateCheckout for a plan-picker Stripe checkout. */
export function trackPlanCheckout(
  checkoutSessionId: string,
  plan: string,
  cadence: string,
): void {
  trackMeta(
    "InitiateCheckout",
    {
      content_type: ContentType.subscription,
      content_ids: [`label.${plan}.${cadence}`],
      currency: META_CURRENCY,
    },
    eventId.initiateCheckout(checkoutSessionId),
  );
}

/**
 * Browser half of Subscribe for a Stripe checkout, deduplicated against the
 * webhook's server event by the checkout session id. Value is left to the
 * server event, which knows what Stripe actually charged.
 */
export function trackStripeSubscribe(checkoutSessionId: string): void {
  trackMeta(
    "Subscribe",
    { content_type: ContentType.subscription, currency: META_CURRENCY },
    eventId.subscribe(checkoutSessionId),
  );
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
