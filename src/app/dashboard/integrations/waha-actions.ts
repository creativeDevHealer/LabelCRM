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
  listUserIntegrations,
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

export type WahaStatus = {
  /** Server-side WAHA availability — false means the feature is off entirely. */
  available: boolean;
  /** The workspace has a session row. */
  configured: boolean;
  status: WahaSessionStatus | "NOT_FOUND" | "DISCONNECTED";
  /** Data-URL PNG while a scan is pending. */
  qr: string | null;
  phone: string | null;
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

async function savedSession(): Promise<{ session: string; phone?: string } | null> {
  const rows = await listUserIntegrations();
  const row = rows.find((i) => i.integrationId === WAHA_INTEGRATION_ID);
  const cfg = row?.config as { session?: string; phone?: string } | undefined;
  return cfg?.session ? { session: cfg.session, phone: cfg.phone } : null;
}

/** Create + start the session, then report status (QR included when pending). */
export async function connectWahaAction(): Promise<{
  status?: WahaStatus;
  error?: string;
}> {
  if (!isWahaConfigured()) {
    return { error: "חיבור WhatsApp אינו מוגדר בשרת" };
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

  const { status, me } = await getSessionStatus(saved.session);
  const qr = status === "SCAN_QR_CODE" ? await getQrDataUrl(saved.session) : null;
  const phone =
    (typeof me?.id === "string" ? me.id.split("@")[0] : undefined) ?? saved.phone ?? null;

  if (status === "WORKING") {
    await upsertUserIntegration({
      integrationId: WAHA_INTEGRATION_ID,
      state: "connected",
      config: { session: saved.session, ...(phone ? { phone } : {}) },
    });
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
