/**
 * WAHA health + session auto-recovery cron.
 *
 * WhatsApp sessions drop for ordinary reasons — the phone goes offline, the
 * container restarts, WhatsApp forces a reconnect. Most of those recover with
 * a restart; only a genuine unlink needs the customer to re-scan a QR. Without
 * this, a dropped session is invisible until a customer complains that a
 * broadcast didn't send.
 *
 * Each run:
 *   1. Ping the WAHA server.
 *   2. For every workspace with a connected session, compare live status to
 *      the stored integration state and correct it.
 *   3. Restart sessions that are STOPPED/FAILED — recoverable without the user.
 *   4. Leave SCAN_QR_CODE alone: restarting would invalidate the QR the user
 *      may be looking at right now. Flag it as needing attention instead.
 *
 * Authorized by `Authorization: Bearer <CRON_SECRET>`; returns a summary the
 * response body doubles as an ops view.
 */

import { NextResponse } from "next/server";

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { reportError } from "@/lib/observability/report";
import {
  getSessionStatus,
  isWahaConfigured,
  pingServer,
  restartSession,
  syncSessionWebhook,
  type WahaSessionStatus,
} from "@/lib/waha/client";
import { WAHA_INTEGRATION_ID } from "@/lib/whatsapp/provider";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** States a restart can plausibly fix, without user involvement. */
const RESTARTABLE: WahaSessionStatus[] = ["STOPPED", "FAILED"];

/** States that need the customer to act — never auto-restart these. */
const NEEDS_USER: WahaSessionStatus[] = [
  "SCAN_QR_CODE",
  "PASSKEY_REQUIRED",
  "PASSKEY_CONFIRMATION_REQUIRED",
];

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

function integrationStateFor(status: WahaSessionStatus | "NOT_FOUND") {
  if (status === "WORKING") return "connected";
  if (status === "FAILED" || status === "NOT_FOUND") return "error";
  return "waiting";
}

type Row = {
  workspace_user_id: string;
  config: { session?: string } | null;
  state: string;
};

async function handle(req: Request) {
  if (!authorized(req)) return new Response("unauthorized", { status: 401 });
  if (!isWahaConfigured()) {
    return NextResponse.json({ ok: false, error: "WAHA not configured" }, { status: 503 });
  }

  const server = await pingServer();
  const admin = tryCreateAdminClient();
  if (!admin) {
    return NextResponse.json({ ok: false, error: "admin client unavailable" }, { status: 500 });
  }

  // Server down: report it loudly and stop. Restarting sessions against an
  // unreachable host would just produce noise.
  if (!server.up) {
    await reportError(new Error(`WAHA server unreachable: ${server.error}`), {
      where: "cron-waha-health",
    });
    return NextResponse.json({ ok: false, server, checked: 0 }, { status: 503 });
  }

  const { data: rows } = await admin
    .from("user_integrations")
    .select("workspace_user_id, config, state")
    .eq("integration_id", WAHA_INTEGRATION_ID);

  const results: {
    workspaceId: string;
    status: string;
    action: "none" | "restarted" | "state_corrected" | "needs_user";
  }[] = [];

  for (const row of (rows ?? []) as Row[]) {
    const session = row.config?.session;
    if (!session) continue;

    try {
      const { status } = await getSessionStatus(session);
      let action: (typeof results)[number]["action"] = "none";

      // Spec 8 §13.2 — a session keeps the webhook events it was created
      // with. Move old ones to `message.any`; a no-op once current, and never
      // touches a session mid-pairing (the update restarts it).
      if (status === "WORKING") {
        await syncSessionWebhook(session).catch((err) =>
          console.warn("[waha-health] webhook sync failed", session, err),
        );
      }

      if (status !== "NOT_FOUND" && RESTARTABLE.includes(status)) {
        await restartSession(session);
        action = "restarted";
      } else if (status !== "NOT_FOUND" && NEEDS_USER.includes(status)) {
        action = "needs_user";
      }

      const desired = integrationStateFor(status);
      if (row.state !== desired) {
        await admin
          .from("user_integrations")
          .update({ state: desired })
          .eq("workspace_user_id", row.workspace_user_id)
          .eq("integration_id", WAHA_INTEGRATION_ID);
        if (action === "none") action = "state_corrected";
      }

      results.push({ workspaceId: row.workspace_user_id, status, action });
    } catch (error) {
      await reportError(error, {
        where: "cron-waha-health",
        extra: { workspaceId: row.workspace_user_id },
      });
      results.push({
        workspaceId: row.workspace_user_id,
        status: "ERROR",
        action: "none",
      });
    }
  }

  const summary = {
    working: results.filter((r) => r.status === "WORKING").length,
    restarted: results.filter((r) => r.action === "restarted").length,
    needsUser: results.filter((r) => r.action === "needs_user").length,
    errored: results.filter((r) => r.status === "ERROR").length,
  };

  return NextResponse.json({
    ok: true,
    server,
    checked: results.length,
    summary,
    results,
    checkedAt: new Date().toISOString(),
  });
}

export async function GET(req: Request) {
  return handle(req);
}
export async function POST(req: Request) {
  return handle(req);
}
