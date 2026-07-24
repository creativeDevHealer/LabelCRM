/**
 * Meta Conversions API sender. Server-only.
 *
 * Best-effort by contract (like the Make webhook): a marketing event must NEVER
 * fail or delay a payment/provisioning path, so every error is swallowed after
 * logging, and the call is a no-op when CAPI isn't configured.
 *
 * Deduplication: pass the same `eventId` here that the browser SDK fires for the
 * matching event (see constants.ts `eventId`), so Meta collapses the pair.
 */

import {
  isMetaCapiEnabled,
  metaCapiEndpoint,
  metaCapiToken,
  metaTestEventCode,
} from "./config";
import { hashEmail, hashExternalId, hashPhone } from "./hash";
import type { Attribution, MetaUserData } from "./attribution";
import type { MetaEventName } from "./constants";

type ActionSource = "website" | "system_generated";

export type MetaCapiEvent = {
  eventName: MetaEventName;
  eventId: string;
  actionSource: ActionSource;
  /** Unix seconds; defaults to now. */
  eventTime?: number;
  eventSourceUrl?: string | null;
  user: MetaUserData;
  attribution?: Attribution | null;
  customData?: Record<string, unknown>;
};

/** Build the hashed `user_data` object, omitting empty fields. */
function buildUserData(
  user: MetaUserData,
  attribution?: Attribution | null,
): Record<string, unknown> {
  const em = hashEmail(user.email);
  const ph = hashPhone(user.phone);
  const externalId = hashExternalId(user.externalId);
  const fbp = user.fbp ?? attribution?.fbp ?? null;
  const fbc = user.fbc ?? attribution?.fbc ?? null;

  const data: Record<string, unknown> = {};
  if (em) data.em = [em];
  if (ph) data.ph = [ph];
  if (externalId) data.external_id = [externalId];
  if (user.clientIpAddress) data.client_ip_address = user.clientIpAddress;
  if (user.clientUserAgent) data.client_user_agent = user.clientUserAgent;
  if (fbp) data.fbp = fbp;
  if (fbc) data.fbc = fbc;
  return data;
}

/** Merge brief-mandated UTM/lead custom fields into custom_data. */
function withAttribution(
  customData: Record<string, unknown> | undefined,
  attribution?: Attribution | null,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...customData };
  if (attribution) {
    const map: Record<string, string | undefined> = {
      utm_source: attribution.utm_source,
      utm_medium: attribution.utm_medium,
      utm_campaign: attribution.utm_campaign,
      utm_ad: attribution.utm_ad,
      utm_adset: attribution.utm_adset,
      lead_id: attribution.lead_id,
    };
    for (const [k, v] of Object.entries(map)) if (v) out[k] = v;
  }
  return out;
}

export async function sendMetaCapiEvent(event: MetaCapiEvent): Promise<void> {
  if (!isMetaCapiEnabled()) return;

  const body: Record<string, unknown> = {
    data: [
      {
        event_name: event.eventName,
        event_time: event.eventTime ?? Math.floor(Date.now() / 1000),
        event_id: event.eventId,
        action_source: event.actionSource,
        ...(event.eventSourceUrl ? { event_source_url: event.eventSourceUrl } : {}),
        ...(event.eventSourceUrl == null && event.attribution?.event_source_url
          ? { event_source_url: event.attribution.event_source_url }
          : {}),
        user_data: buildUserData(event.user, event.attribution),
        custom_data: withAttribution(event.customData, event.attribution),
      },
    ],
  };

  const testCode = metaTestEventCode();
  if (testCode) body.test_event_code = testCode;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(
      `${metaCapiEndpoint()}?access_token=${encodeURIComponent(metaCapiToken())}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      console.warn(
        `[meta-capi] ${event.eventName} rejected (${res.status}):`,
        text.slice(0, 500),
      );
    }
  } catch (err) {
    console.warn(
      `[meta-capi] ${event.eventName} send failed (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
  }
}

/** Extract client IP + user-agent from a request's headers for CAPI matching. */
export function requestSignals(headers: Headers): {
  clientIpAddress: string | null;
  clientUserAgent: string | null;
} {
  const fwd = headers.get("x-forwarded-for");
  const ip =
    (fwd ? fwd.split(",")[0]?.trim() : null) ||
    headers.get("x-real-ip") ||
    null;
  return {
    clientIpAddress: ip,
    clientUserAgent: headers.get("user-agent"),
  };
}
