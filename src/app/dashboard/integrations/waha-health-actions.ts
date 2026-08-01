"use server";

/**
 * WAHA operational visibility for the workspace owner.
 *
 * Answers the two questions a dead WhatsApp integration raises: "is the server
 * up?" and "what state is my session actually in?" — without needing shell
 * access to the WAHA box.
 *
 * Deliberately scoped to the caller's own session. The WAHA admin API can see
 * every tenant's session, and that view must never be reachable from a
 * workspace-level action.
 */

import { createClient } from "@/lib/supabase/server";
import { listUserIntegrations } from "@/lib/db/integrations";
import {
  ensureSession,
  getSessionStatus,
  isWahaConfigured,
  pingServer,
  restartSession,
  sessionNameFor,
  type WahaSessionStatus,
} from "@/lib/waha/client";
import { WAHA_INTEGRATION_ID } from "@/lib/whatsapp/provider";

export type WahaHealth = {
  configured: boolean;
  serverUp: boolean;
  serverError: string | null;
  sessionStatus: WahaSessionStatus | "NOT_FOUND" | "NONE";
  /** True when only the customer can fix it (needs a fresh QR scan). */
  needsUserAction: boolean;
  phone: string | null;
};

export async function wahaHealthAction(): Promise<WahaHealth> {
  const base: WahaHealth = {
    configured: false,
    serverUp: false,
    serverError: null,
    sessionStatus: "NONE",
    needsUserAction: false,
    phone: null,
  };
  if (!isWahaConfigured()) return base;

  const server = await pingServer();
  if (!server.up) {
    return { ...base, configured: true, serverError: server.error ?? "unreachable" };
  }

  const rows = await listUserIntegrations();
  const cfg = rows.find((i) => i.integrationId === WAHA_INTEGRATION_ID)?.config as
    | { session?: string; phone?: string }
    | undefined;

  if (!cfg?.session) {
    return { ...base, configured: true, serverUp: true };
  }

  const { status, me } = await getSessionStatus(cfg.session);
  return {
    configured: true,
    serverUp: true,
    serverError: null,
    sessionStatus: status,
    needsUserAction:
      status === "SCAN_QR_CODE" ||
      status === "PASSKEY_REQUIRED" ||
      status === "PASSKEY_CONFIRMATION_REQUIRED",
    phone:
      (typeof me?.id === "string" ? me.id.split("@")[0] : undefined) ??
      cfg.phone ??
      null,
  };
}

/**
 * Manual "try to fix it" for the workspace's own session — the same restart the
 * health cron performs, on demand. Recreates the session if the server has
 * forgotten it entirely (e.g. the sessions volume was lost).
 */
export async function restartWahaSessionAction(): Promise<{
  ok?: true;
  error?: string;
}> {
  if (!isWahaConfigured()) return { error: "שירות WhatsApp אינו מוגדר בשרת" };

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const userId = data.user?.id;
  if (!userId) return { error: "לא מחובר." };

  // Derived from auth, never from input — a caller cannot restart someone
  // else's session by passing a name.
  const session = sessionNameFor(userId);
  try {
    const { status } = await getSessionStatus(session);
    if (status === "NOT_FOUND") {
      await ensureSession(session);
    } else {
      await restartSession(session);
    }
    return { ok: true };
  } catch (err) {
    return {
      error: `הפעלה מחדש נכשלה: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
