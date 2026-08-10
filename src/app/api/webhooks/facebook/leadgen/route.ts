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
import { after, NextResponse } from "next/server";

// Lead processing runs in `after()`, i.e. AFTER the response is flushed.
// On a serverless host the invocation is only kept alive for that work by
// the platform's waitUntil primitive, which `after` hooks into — but the
// route still needs the Node runtime (node:crypto below) and a duration
// budget large enough for the Graph fetch + inserts of every lead in the
// batch. Without maxDuration the default cap can cut long batches short.
export const runtime = "nodejs";
export const maxDuration = 60;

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

  // Collect every leadgen change in the batch first, then hand the whole
  // list to `after()`.
  //
  // This used to call processLeadgenChange() WITHOUT awaiting it and return
  // 200 immediately. On a serverless host that silently dropped every lead:
  // the invocation is frozen the moment the response is flushed, so the
  // Graph API fetch and all the Supabase inserts never ran — and because
  // Meta had received a 200 it never redelivered. `after()` is the
  // supported way to keep post-response work alive (Next wires it to the
  // platform's waitUntil), while still answering Meta fast.
  const changes = (payload.entry ?? []).flatMap((entry) =>
    (entry.changes ?? [])
      .filter((change) => change.field === "leadgen")
      .map((change) => change.value)
      .filter((v) => v.leadgen_id && v.page_id)
      .map((v) => ({
        leadgenId: v.leadgen_id as string,
        pageId: v.page_id as string,
        formId: v.form_id,
        adId: v.ad_id,
        createdTime: v.created_time
          ? new Date(v.created_time * 1000).toISOString()
          : new Date().toISOString(),
      })),
  );

  if (changes.length > 0) {
    after(async () => {
      // Dynamic import keeps the GET verification path free of the
      // processor's dependencies (Meta times out if cold start exceeds ~5s).
      const { processLeadgenChange } = await import(
        "@/lib/facebook/lead-processor"
      );
      // Sequential: a batch is normally 1-2 leads, and serialising keeps us
      // from opening a burst of Graph + Postgres connections per delivery.
      for (const change of changes) {
        try {
          await processLeadgenChange(change);
        } catch (err) {
          console.error(
            `[fb-leadgen] processing failed for lead ${change.leadgenId} on page ${change.pageId}:`,
            err,
          );
        }
      }
    });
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
