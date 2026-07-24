/**
 * High-level Meta CAPI revenue events, shaped per the "SDK protocol" brief.
 * Server-only. Each is best-effort (sendMetaCapiEvent swallows failures).
 *
 * Dedup: Subscribe shares a session-derived id with the browser SDK event;
 * InitialPayment/Purchase are server-only and keyed by transaction id (so a
 * webhook + return, or a retried cron, can't double-count the same charge).
 */

import { sendMetaCapiEvent } from "./capi";
import type { Attribution, MetaUserData } from "./attribution";
import {
  ContentType,
  eventId,
  META_CURRENCY,
  MetaEvent,
  SUBSCRIPTION_TERM_MONTHLY,
} from "./constants";

/** Brief "Subscribe" — first-time package purchase (trial start or immediate). */
export async function emitSubscribe(o: {
  sessionId: string;
  user: MetaUserData;
  attribution: Attribution | null;
  productIdentifier: string;
  /** Amount actually paid now (0 for a trial start). */
  value: number;
}): Promise<void> {
  await sendMetaCapiEvent({
    eventName: MetaEvent.Subscribe,
    eventId: eventId.subscribe(o.sessionId),
    actionSource: "website",
    eventSourceUrl: o.attribution?.event_source_url ?? null,
    user: o.user,
    attribution: o.attribution,
    customData: {
      content_type: ContentType.subscription,
      content_ids: [o.productIdentifier],
      value: o.value,
      currency: META_CURRENCY,
      subscription_term: SUBSCRIPTION_TERM_MONTHLY,
    },
  });
}

/** Brief "InitialPayment" — the first actual charge for an order. */
export async function emitInitialPayment(o: {
  transactionId: string;
  user: MetaUserData;
  attribution: Attribution | null;
  /** Brief says [office number]; we have no office concept → product identifier. */
  contentId: string;
  value: number;
}): Promise<void> {
  await sendMetaCapiEvent({
    eventName: MetaEvent.InitialPayment,
    eventId: eventId.initialPayment(o.transactionId),
    actionSource: "system_generated",
    user: o.user,
    attribution: o.attribution,
    customData: {
      content_type: ContentType.initialPayment,
      content_ids: [o.contentId],
      value: o.value,
      currency: META_CURRENCY,
      transaction_id: o.transactionId,
    },
  });
}

/** Brief "Purchase" — auto/manual renewal charge. */
export async function emitPurchase(o: {
  transactionId: string;
  user: MetaUserData;
  attribution: Attribution | null;
  productIdentifier: string;
  value: number;
}): Promise<void> {
  await sendMetaCapiEvent({
    eventName: MetaEvent.Purchase,
    eventId: eventId.purchase(o.transactionId),
    actionSource: "system_generated",
    user: o.user,
    attribution: o.attribution,
    customData: {
      content_type: ContentType.subscription,
      content_ids: [o.productIdentifier],
      value: o.value,
      currency: META_CURRENCY,
      transaction_id: o.transactionId,
      subscription_term: SUBSCRIPTION_TERM_MONTHLY,
    },
  });
}

/** Assemble hashed-ready user data from a contact lookup + stored attribution. */
export function metaUser(
  userId: string,
  contact: { email: string | null; phone: string | null },
  attribution: Attribution | null,
): MetaUserData {
  return {
    email: contact.email,
    phone: contact.phone,
    externalId: userId,
    fbp: attribution?.fbp ?? null,
    fbc: attribution?.fbc ?? null,
  };
}
