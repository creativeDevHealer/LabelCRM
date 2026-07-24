/**
 * Meta (Facebook) Pixel + Conversions API configuration.
 *
 * Everything is env-driven; absent config = tracking disabled. This mirrors the
 * GTM (`NEXT_PUBLIC_GTM_ID`) and Make webhook (`MAKE_SUBSCRIBE_WEBHOOK_URL`)
 * pattern already in this codebase, so dev/staging run silently with nothing set.
 *
 *   NEXT_PUBLIC_META_PIXEL_ID   – pixel id (browser SDK + CAPI target)
 *   META_CAPI_ACCESS_TOKEN      – server-only Conversions API token
 *   META_TEST_EVENT_CODE        – optional; routes server events to the Test tab
 *   META_GRAPH_API_VERSION      – optional; defaults below
 *
 * Safe to import from both server and client: the CAPI token line resolves to
 * "" in the browser bundle (Next only inlines NEXT_PUBLIC_* vars), so the secret
 * never ships to the client.
 */

/** Public pixel id — needed for the base pixel and every browser-side event. */
export const META_PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() ?? "";

const META_CAPI_TOKEN = process.env.META_CAPI_ACCESS_TOKEN?.trim() ?? "";
const META_TEST_EVENT_CODE = process.env.META_TEST_EVENT_CODE?.trim() ?? "";
const META_GRAPH_VERSION =
  process.env.META_GRAPH_API_VERSION?.trim() || "v21.0";

/** Browser SDK can fire once a pixel id exists. */
export function isMetaPixelEnabled(): boolean {
  return META_PIXEL_ID.length > 0;
}

/** Server CAPI needs both the pixel id and an access token. */
export function isMetaCapiEnabled(): boolean {
  return META_PIXEL_ID.length > 0 && META_CAPI_TOKEN.length > 0;
}

export function metaCapiEndpoint(): string {
  return `https://graph.facebook.com/${META_GRAPH_VERSION}/${META_PIXEL_ID}/events`;
}

export function metaCapiToken(): string {
  return META_CAPI_TOKEN;
}

export function metaTestEventCode(): string {
  return META_TEST_EVENT_CODE;
}
