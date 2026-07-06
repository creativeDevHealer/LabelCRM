/**
 * Facebook Lead Forms — webhook receiver.
 *
 * GET  → Facebook's webhook verification challenge. Returns the
 *        `hub.challenge` value when `hub.verify_token` matches our
 *        FB_WEBHOOK_VERIFY_TOKEN env var.
 *
 * POST → New leadgen notification. Verifies the X-Hub-Signature-256
 *        header signed with our App Secret, then processes each
 *        change asynchronously.
 *
 * IMPORTANT: this endpoint runs UNAUTHENTICATED. Anyone can POST to
 * it. The HMAC signature check is the ONLY authentication. Service-
 * role Supabase client is used inside the lead processor because
 * inserting facebook_leads rows by leadgen_id needs to look up
 * facebook_pages across workspaces (we don't know which workspace
 * owns the lead until we look up the page_id).
 */

import crypto from "node:crypto";
import { NextResponse } from "next/server";

/* ---- GET: verification ---- */

export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expected = process.env.FB_WEBHOOK_VERIFY_TOKEN;
  if (
    mode === "subscribe" &&
    expected &&
    token === expected &&
    challenge
  ) {
    // FB expects the raw challenge string, not JSON.
    return new Response(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }
  return new Response("forbidden", { status: 403 });
}

/* ---- POST: lead notification ---- */

type LeadgenChangeValue = {
  ad_id?: string;
  adgroup_id?: string;
  created_time?: number;
  form_id?: string;
  leadgen_id?: string;
  page_id?: string;
};

type LeadgenChange = {
  field: string;
  value: LeadgenChangeValue;
};

type LeadgenEntry = {
  id: string;        // page id
  time: number;
  changes: LeadgenChange[];
};

type LeadgenPayload = {
  object: string;    // "page"
  entry: LeadgenEntry[];
};

export async function POST(req: Request) {
  const rawBody = await req.text();
  if (!verifySignature(req, rawBody)) {
    return new Response("bad signature", { status: 401 });
  }

  let payload: LeadgenPayload;
  try {
    payload = JSON.parse(rawBody) as LeadgenPayload;
  } catch {
    return new Response("invalid json", { status: 400 });
  }
  if (payload.object !== "page") {
    return new Response("ignored", { status: 200 });
  }

  // Process each change. We DON'T await Promise.all here — FB expects
  // a fast 200 response, and we don't want one slow lead to time the
  // whole notification out. Fire-and-forget per change with errors
  // logged; FB will redeliver on real failures.
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "leadgen") continue;
      const v = change.value;
      if (!v.leadgen_id || !v.page_id) continue;
      // No await — fire and continue. Dynamic import keeps GET verification
      // fast (Meta times out if cold-start + heavy deps exceed ~5s).
      const { processLeadgenChange } = await import(
        "@/lib/facebook/lead-processor"
      );
      processLeadgenChange({
        leadgenId: v.leadgen_id,
        pageId: v.page_id,
        formId: v.form_id,
        adId: v.ad_id,
        createdTime: v.created_time
          ? new Date(v.created_time * 1000).toISOString()
          : new Date().toISOString(),
      }).catch((err) => {
        // eslint-disable-next-line no-console
        console.error("[fb-leadgen] processing failed:", err);
      });
    }
  }

  return NextResponse.json({ ok: true });
}

/* ---- Signature verification ---- */

function verifySignature(req: Request, rawBody: string): boolean {
  const appSecret = process.env.FB_APP_SECRET;
  if (!appSecret) return false;
  const header = req.headers.get("x-hub-signature-256");
  if (!header || !header.startsWith("sha256=")) return false;
  const supplied = header.slice("sha256=".length);
  const expected = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody)
    .digest("hex");
  // Use timingSafeEqual to avoid timing attacks.
  try {
    return crypto.timingSafeEqual(
      Buffer.from(supplied, "hex"),
      Buffer.from(expected, "hex"),
    );
  } catch {
    return false;
  }
}
