/**
 * WhatsApp sending — the single entry point for anything that sends WhatsApp.
 *
 * Backed by self-hosted WAHA (see docs/waha-setup.md). Everything goes through
 * this module rather than calling the WAHA client directly, so the backend
 * stays swappable: adding a second provider means adding a branch here, not
 * touching the broadcast worker or the UI.
 *
 * Green API was removed on 2026-07-31 in favour of WAHA — one self-hosted
 * server with a session per workspace, instead of a hosted instance (and a
 * per-instance fee) per customer.
 */

import {
  getSessionStatus,
  isWahaConfigured,
  sendText,
  type WahaConfig,
} from "@/lib/waha/client";

export const WAHA_INTEGRATION_ID = "whatsapp-waha";

export type SendResult = {
  ok: boolean;
  error?: string;
  /** WhatsApp message id, when the provider returned one. Lets the caller
   *  persist the outbound message under the same key the echo webhook uses,
   *  so the two converge on one row instead of duplicating. */
  messageId?: string;
};

export type ResolvedSender =
  | {
      ok: true;
      send: (phone: string, message: string) => Promise<SendResult>;
    }
  | { ok: false; error: string };

/** Loads a user_integrations config row. Injected so this stays testable. */
export type ConfigLoader = <T>(integrationId: string) => Promise<T | null>;

/**
 * Return a ready-to-use sender for this workspace, or a human-readable
 * (Hebrew) reason why sending isn't possible.
 *
 * The session is verified before returning: a broadcast that would fail on
 * every recipient should fail once, up front, with a clear reason — not
 * silently mark hundreds of recipients failed one by one.
 */
export async function resolveWhatsAppSender(
  loadConfig: ConfigLoader,
): Promise<ResolvedSender> {
  if (!isWahaConfigured()) {
    return { ok: false, error: "שירות WhatsApp אינו מוגדר בשרת" };
  }

  const waha = await loadConfig<WahaConfig>(WAHA_INTEGRATION_ID);
  if (!waha?.session) {
    return { ok: false, error: "חיבור WhatsApp אינו מוגדר" };
  }

  // An unreachable WAHA server (wrong WAHA_BASE_URL, container down, firewall)
  // must degrade to "this workspace can't send" — never throw. The broadcast
  // worker loops over tenants without a per-row catch, so an exception here
  // would abort every other workspace's batch too.
  let status: Awaited<ReturnType<typeof getSessionStatus>>["status"];
  try {
    ({ status } = await getSessionStatus(waha.session));
  } catch (err) {
    console.error("[whatsapp] WAHA unreachable", err);
    return { ok: false, error: "שרת WhatsApp אינו זמין כרגע" };
  }

  if (status !== "WORKING") {
    return {
      ok: false,
      error: `חיבור WhatsApp אינו פעיל (${status.toLowerCase()})`,
    };
  }

  return {
    ok: true,
    // `target` is either a phone number (broadcasts) or a full chat id such as
    // "…@c.us" / "…@lid" (replies). A chat id is passed through untouched —
    // see sendText for why a LID must never be rebuilt as a phone JID.
    send: async (target, message) => {
      const res = target.includes("@")
        ? await sendText(waha.session, { chatId: target, message })
        : await sendText(waha.session, { phone: target, message });
      return { ok: res.ok, error: res.error, messageId: res.id };
    },
  };
}
