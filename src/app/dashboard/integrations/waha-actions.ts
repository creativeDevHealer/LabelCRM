"use server";

/**
 * WAHA WhatsApp connect flow — server actions.
 *
 * The whole user journey is: click Connect → a QR appears → scan it from
 * WhatsApp (Settings → Linked Devices) → connected. No credentials to paste,
 * unlike the Green API flow this replaces.
 *
 * The session name is derived server-side from the caller's own id, so a user
 * can never address another workspace's session by manipulating input.
 */

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import {
  disconnectUserIntegration,
  listOwnIntegrationsForConnect,
  upsertUserIntegration,
} from "@/lib/db/integrations";
import {
  deleteSession,
  ensureSession,
  getQrDataUrl,
  getSessionStatus,
  isWahaConfigured,
  sessionNameFor,
  type WahaSessionStatus,
} from "@/lib/waha/client";
import { WAHA_INTEGRATION_ID } from "@/lib/whatsapp/provider";
import { trackEvent } from "@/lib/analytics/events";
import { getCurrentTeamId } from "@/lib/db/teams";
import { importWhatsAppHistory } from "@/lib/waha/history";

export type WahaStatus = {
  /** Server-side WAHA availability — false means the feature is off entirely. */
  available: boolean;
  /** The workspace has a session row. */
  configured: boolean;
  status: WahaSessionStatus | "NOT_FOUND" | "DISCONNECTED";
  /** Data-URL PNG while a scan is pending. */
  qr: string | null;
  phone: string | null;
  /** Set when the WAHA server could not be reached or refused us. The feature
   *  is configured but currently unusable — distinct from "not connected". */
  error?: string;
};

const OFFLINE: WahaStatus = {
  available: false,
  configured: false,
  status: "DISCONNECTED",
  qr: null,
  phone: null,
};

/** The session name is derived from this id — never from client input. */
async function currentUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

async function savedSession(): Promise<{
  session: string;
  phone?: string;
  /** Stored connection state before this poll — lets the caller tell a fresh
   *  connection from a session that was already up. */
  state?: string;
} | null> {
  // Ungated: this is also the onboarding QR panel's read, and onboarding runs
  // before the user has a subscription (see listOwnIntegrationsForConnect).
  const rows = await listOwnIntegrationsForConnect();
  const row = rows.find((i) => i.integrationId === WAHA_INTEGRATION_ID);
  const cfg = row?.config as { session?: string; phone?: string } | undefined;
  return cfg?.session
    ? { session: cfg.session, phone: cfg.phone, state: row?.state }
    : null;
}

/** Create + start the session, then report status (QR included when pending). */
export async function connectWahaAction(): Promise<{
  status?: WahaStatus;
  error?: string;
}> {
  if (!isWahaConfigured()) {
    return { error: "חיבור וואטסאפ אינו מוגדר בשרת" };
  }
  const userId = await currentUserId();
  if (!userId) return { error: "לא מחובר." };

  const session = sessionNameFor(userId);
  try {
    await ensureSession(session);
  } catch (err) {
    return {
      error: `יצירת החיבור נכשלה: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const res = await upsertUserIntegration({
    integrationId: WAHA_INTEGRATION_ID,
    state: "waiting",
    config: { session },
  });
  if (res.error) return { error: res.error };

  revalidatePath("/dashboard/integrations");
  return { status: await wahaStatusAction() };
}

/**
 * Poll connection state. The webhook also flips the integration row on
 * `session.status`, but the UI polls too so the QR screen updates promptly
 * even if a webhook is delayed or the server isn't publicly reachable in dev.
 */
export async function wahaStatusAction(): Promise<WahaStatus> {
  if (!isWahaConfigured()) return OFFLINE;
  const saved = await savedSession();
  if (!saved) {
    return { ...OFFLINE, available: true };
  }

  // The WAHA client throws on any non-OK response (a wrong API key, a 502, a
  // DNS failure, a 20s timeout). This action is polled by the WhatsApp page, so
  // an uncaught throw here turns every poll into a 500 and leaves the UI stuck
  // on a loading skeleton — it never gets to render the "connect" panel that
  // would tell the user what is actually wrong.
  let status: Awaited<ReturnType<typeof getSessionStatus>>["status"];
  let me: Awaited<ReturnType<typeof getSessionStatus>>["me"];
  try {
    ({ status, me } = await getSessionStatus(saved.session));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error("[waha] status poll failed", detail);
    return {
      available: true,
      configured: true,
      status: "DISCONNECTED",
      qr: null,
      phone: saved.phone ?? null,
      error: "לא ניתן להתחבר לשרת וואטסאפ כרגע",
    };
  }

  let qr: string | null = null;
  if (status === "SCAN_QR_CODE") {
    try {
      qr = await getQrDataUrl(saved.session);
    } catch (err) {
      // A missing QR is not fatal — the panel can still show the state and
      // let the user retry.
      console.error("[waha] qr fetch failed", err);
    }
  }

  const phone =
    (typeof me?.id === "string" ? me.id.split("@")[0] : undefined) ?? saved.phone ?? null;

  if (status === "WORKING") {
    // The panel polls this action, so the upsert runs on every tick while
    // connected. `saved.state` is the pre-poll value, which makes this the
    // transition into WORKING rather than "still working" — otherwise §41's
    // whatsapp_connected would be emitted every few seconds.
    const justConnected = saved.state !== "connected";
    await upsertUserIntegration({
      integrationId: WAHA_INTEGRATION_ID,
      state: "connected",
      config: { session: saved.session, ...(phone ? { phone } : {}) },
    });
    if (justConnected) {
      const supabase = await createClient();
      const { data } = await supabase.auth.getClaims();
      const userId = data?.claims?.sub ?? null;
      const teamId = await getCurrentTeamId();
      void trackEvent({
        type: "whatsapp_connected",
        userId,
        teamId,
        objectType: "integration",
        objectId: WAHA_INTEGRATION_ID,
      });
      // Pull the conversations already on the phone. WAHA never replays them
      // to the webhook, so without this a freshly-paired number shows an empty
      // inbox until someone happens to message in.
      //
      // Not awaited: this polling action drives the connect panel's spinner,
      // and a hundred conversations must not hold the UI. The import is
      // idempotent, so a page reload mid-run costs nothing.
      if (userId) {
        void importWhatsAppHistory({
          session: saved.session,
          workspaceUserId: userId,
          teamId,
        }).then((r) => {
          console.info("[waha] history import", r);
        });
      }
    }
  }

  return { available: true, configured: true, status, qr, phone };
}

/** Log out + delete the session on the WAHA server, then drop the row. */
export async function disconnectWahaAction(): Promise<{ error?: string }> {
  const saved = await savedSession();
  if (saved) {
    try {
      await deleteSession(saved.session);
    } catch (err) {
      // Never block the user's disconnect on the remote call — the row is
      // removed regardless, and an orphaned session can be reaped separately.
      console.warn("[waha] session delete failed", err);
    }
  }
  const res = await disconnectUserIntegration(WAHA_INTEGRATION_ID);
  revalidatePath("/dashboard/integrations");
  return res;
}
