/**
 * WAHA webhook receiver (PUBLIC — no session cookie).
 *
 * WAHA POSTs session and message events here. Authenticity is established by
 * an HMAC-SHA512 signature over the raw body, using the per-session key we set
 * when creating the session (see lib/waha/client → sessionConfig).
 *
 * Tenant routing: the envelope's `session` name encodes the workspace id
 * (`w-<workspace-id>`). We never trust a workspace id sent in the body — it is
 * derived from the session name, which only our server ever assigns.
 *
 * Envelope: { id, timestamp, event, session, payload, ... }
 * Docs: https://waha.devlike.pro/docs/how-to/events/
 */

import { NextResponse } from "next/server";
import crypto from "node:crypto";

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { workspaceIdFromSession, type WahaSessionStatus } from "@/lib/waha/client";
import { WAHA_INTEGRATION_ID } from "@/lib/whatsapp/provider";
import {
  storeWhatsAppAck,
  storeWhatsAppMessage,
  type WahaMessagePayload,
} from "@/lib/waha/messages";
import { archiveInBackground } from "@/lib/waha/media-store";
import { deriveMessageType, isMediaType } from "@/lib/whatsapp/media";
import { reportError } from "@/lib/observability/report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Timing-safe HMAC check.
 *
 * With no secret configured this endpoint accepts anything — which is fine on
 * a laptop and catastrophic in production: it is public, and forged events can
 * inject conversations into any workspace or flip an integration to
 * "connected" for a number nobody is holding. A dropped or renamed env var
 * must therefore fail CLOSED, not silently disable authentication.
 */
function verifySignature(rawBody: string, header: string | null): boolean {
  const secret = process.env.WAHA_WEBHOOK_SECRET?.trim();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      console.error(
        "[waha-webhook] WAHA_WEBHOOK_SECRET is not set — rejecting all events." +
          " Set it to the value configured on the WAHA session.",
      );
      return false;
    }
    console.warn(
      "[waha-webhook] no WAHA_WEBHOOK_SECRET — signature check skipped (dev only).",
    );
    return true;
  }
  if (!header) return false;
  const expected = crypto
    .createHmac("sha512", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(header.trim(), "utf8");
  // timingSafeEqual throws on length mismatch, which is itself a signal.
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

type Envelope = {
  id?: string;
  /** WAHA emits this in seconds or milliseconds depending on the event. */
  timestamp?: number;
  event?: string;
  session?: string;
  payload?: Record<string, unknown>;
  me?: { id?: string; pushName?: string } | null;
};

/** Normalise WAHA's seconds-or-millis timestamps to millis. */
function toMillis(ts: number | undefined): number | null {
  if (typeof ts !== "number" || !Number.isFinite(ts)) return null;
  return ts < 1e12 ? ts * 1000 : ts;
}

/** WORKING is the only state in which the number can actually send. */
function integrationStateFor(status: WahaSessionStatus): "connected" | "waiting" | "error" {
  if (status === "WORKING") return "connected";
  if (status === "FAILED") return "error";
  return "waiting";
}

export async function POST(request: Request) {
  const raw = await request.text();

  if (!verifySignature(raw, request.headers.get("x-webhook-hmac"))) {
    // 401 rather than 403: the request failed to authenticate at all.
    return new Response("invalid signature", { status: 401 });
  }

  let body: Envelope;
  try {
    body = JSON.parse(raw) as Envelope;
  } catch {
    return new Response("invalid json", { status: 400 });
  }

  const workspaceId = body.session ? workspaceIdFromSession(body.session) : null;
  if (!workspaceId) {
    // Unknown session naming — ack so WAHA stops retrying a message we will
    // never be able to route, but record it as a real misconfiguration.
    console.warn("[waha-webhook] unroutable session", body.session);
    return NextResponse.json({ ok: true, ignored: "unroutable_session" });
  }

  try {
    switch (body.event) {
      case "session.status": {
        const status = (body.payload?.status as WahaSessionStatus) ?? "STOPPED";
        await applySessionStatus(
          workspaceId,
          status,
          body.me ?? null,
          toMillis(body.timestamp),
        );
        break;
      }
      // Spec 8 §13.2 — `message.any` is `message` plus everything sent from
      // this account: from the phone (voice notes recorded there never
      // reached the inbox) and through the API (the echo of our own sends).
      // Sessions created before the switch keep sending `message` until their
      // config is refreshed, so both are handled; the upsert makes a double
      // delivery harmless.
      case "message":
      case "message.any": {
        const payload = (body.payload ?? {}) as WahaMessagePayload;
        const stored = await storeWhatsAppMessage(workspaceId, payload);
        // Copy the attachment into our own storage while WAHA still has it
        // (180 seconds by default). Runs after the response, so WAHA gets its
        // 200 at the usual speed; if it fails, the proxy fetches on demand.
        if (
          stored &&
          payload.id &&
          (payload.hasMedia === true || isMediaType(deriveMessageType(payload)))
        ) {
          archiveInBackground(workspaceId, payload.id.trim());
        }
        break;
      }
      case "message.ack": {
        const p = (body.payload ?? {}) as { id?: string; ack?: number };
        await storeWhatsAppAck(workspaceId, p);
        break;
      }
      default:
        break;
    }
  } catch (error) {
    await reportError(error, {
      where: "waha-webhook",
      extra: { event: body.event, session: body.session },
    });
    // 200 anyway: a failure on our side shouldn't make WAHA retry forever.
    return NextResponse.json({ ok: false });
  }

  return NextResponse.json({ ok: true });
}

/** Mirror the live session state onto the workspace's integration row. */
async function applySessionStatus(
  workspaceId: string,
  status: WahaSessionStatus,
  me: Envelope["me"],
  eventAtMs: number | null,
): Promise<void> {
  const admin = tryCreateAdminClient();
  if (!admin) return;

  const { data: row } = await admin
    .from("user_integrations")
    .select("config")
    .eq("workspace_user_id", workspaceId)
    .eq("integration_id", WAHA_INTEGRATION_ID)
    .maybeSingle<{ config: Record<string, unknown> | null }>();

  // No row means the workspace never connected (or already disconnected) —
  // don't resurrect it from a late event.
  if (!row) return;

  // Unlike message events, status writes are not idempotent: applying them out
  // of order (a retry, a redelivery, or a replayed capture) can take a live
  // session back to STOPPED. Ignore anything older than what we already
  // applied. Events with no usable timestamp still apply — dropping them would
  // be worse than a rare out-of-order write.
  const prevAt = Number((row.config ?? {}).last_status_at ?? 0);
  if (eventAtMs != null && prevAt > 0 && eventAtMs < prevAt) {
    return;
  }

  const phone = typeof me?.id === "string" ? me.id.split("@")[0] : undefined;
  await admin
    .from("user_integrations")
    .update({
      state: integrationStateFor(status),
      config: {
        ...(row.config ?? {}),
        ...(phone ? { phone } : {}),
        ...(me?.pushName ? { pushName: me.pushName } : {}),
        last_status: status,
        ...(eventAtMs != null ? { last_status_at: eventAtMs } : {}),
      },
    })
    .eq("workspace_user_id", workspaceId)
    .eq("integration_id", WAHA_INTEGRATION_ID);
}

/** WAHA sends a GET probe when validating the URL. */
export async function GET() {
  return NextResponse.json({ ok: true });
}
