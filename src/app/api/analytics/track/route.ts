/**
 * §12 / §41 — public beacon for the two pre-signup funnel events.
 *
 * `landing_page_viewed` and `signup_started` happen before anyone has an
 * account, so they can't be written from a session-scoped server action. This
 * route accepts them from the browser.
 *
 * Being public, it accepts NOTHING but those two event names and stores no
 * caller-supplied payload beyond the path — a beacon that took arbitrary event
 * types and metadata would let anyone poison every number on the §8 dashboard.
 *
 * Unique visitors (§12) come from a first-party `lbl_vid` cookie: a random id
 * with no personal data in it, set here rather than in the client so it is
 * httpOnly and survives as one identity across the landing → signup hop.
 */

import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { trackEvent } from "@/lib/analytics/events";

const VISITOR_COOKIE = "lbl_vid";
const VISITOR_MAX_AGE_DAYS = 180;

/** The only events this public endpoint may raise. */
const ALLOWED = new Set(["landing_page_viewed", "signup_started"]);

export async function POST(request: NextRequest) {
  let body: { event?: string; path?: string };
  try {
    body = (await request.json()) as { event?: string; path?: string };
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const event = body.event ?? "";
  if (!ALLOWED.has(event)) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  let visitorId = request.cookies.get(VISITOR_COOKIE)?.value ?? "";
  const isNewVisitor = !visitorId;
  if (isNewVisitor) visitorId = randomUUID();

  await trackEvent({
    type: event as "landing_page_viewed" | "signup_started",
    source: "web",
    metadata: {
      visitorId,
      // Trimmed hard: this is attacker-controlled text landing in a jsonb
      // column that admins read.
      path: String(body.path ?? "").slice(0, 200),
      newVisitor: isNewVisitor,
    },
  });

  const res = NextResponse.json({ ok: true });
  if (isNewVisitor) {
    res.cookies.set(VISITOR_COOKIE, visitorId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: VISITOR_MAX_AGE_DAYS * 24 * 3600,
    });
  }
  return res;
}
