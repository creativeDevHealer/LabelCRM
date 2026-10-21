/**
 * §12 / §41 — public beacon for the pre-account funnel events.
 *
 * `landing_page_viewed` and `signup_started` happen before anyone has an
 * account, and since Dev Corrections 13 so do the first onboarding pages
 * (`onboarding_step_viewed`) — the questionnaire now comes before Sign Up. So
 * they can't be written from a session-scoped server action; this route
 * accepts them from the browser.
 *
 * Being public, it accepts NOTHING but those event names (and, for onboarding,
 * a step from the funnel's own list) and stores no caller-supplied payload
 * beyond the path — a beacon that took arbitrary event types and metadata
 * would let anyone poison every number on the §8 dashboard.
 *
 * Unique visitors (§12) come from a first-party `lbl_vid` cookie: a random id
 * with no personal data in it, set here rather than in the client so it is
 * httpOnly and survives as one identity across landing → onboarding → signup.
 *
 * Dev Corrections 13, Task 4.7/4.8 — when the caller is signed in, the event
 * is recorded on the user AND every earlier anonymous event of the same
 * browser is moved onto that user. The console counts distinct
 * `user_id ?? visitorId` per step, so a person who answered the questions
 * anonymously and then registered is one person, not two.
 */

import { NextResponse, type NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { trackEvent } from "@/lib/analytics/events";
import { createClient } from "@/lib/supabase/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { ONBOARDING_FUNNEL } from "@/lib/onboarding/funnel";

const VISITOR_COOKIE = "lbl_vid";
const VISITOR_MAX_AGE_DAYS = 180;

type BeaconEvent = "landing_page_viewed" | "signup_started" | "onboarding_step_viewed";

/** The only events this public endpoint may raise. */
const ALLOWED = new Set<string>([
  "landing_page_viewed",
  "signup_started",
  "onboarding_step_viewed",
]);

/** Valid `step` values: the funnel's own routes, last segment. */
const STEPS = new Set(ONBOARDING_FUNNEL.map((r) => r.split("/").pop()!));

/** The signed-in user, if any. The route bypasses session refresh (it is
 *  public), so an expired access token simply reads as anonymous. */
async function currentUserId(): Promise<string | null> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    return (data?.claims?.sub as string | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Move this browser's anonymous events onto the user it now belongs to. */
async function adoptVisitor(visitorId: string, userId: string): Promise<void> {
  const db = tryCreateAdminClient();
  if (!db) return;
  const { error } = await db
    .from("analytics_events")
    .update({ user_id: userId })
    .is("user_id", null)
    .eq("metadata->>visitorId", visitorId);
  if (error) console.error("analytics: visitor adoption failed", error.message);
}

export async function POST(request: NextRequest) {
  let body: { event?: string; path?: string; step?: string };
  try {
    body = (await request.json()) as { event?: string; path?: string; step?: string };
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const event = body.event ?? "";
  if (!ALLOWED.has(event)) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const step = String(body.step ?? "");
  if (event === "onboarding_step_viewed" && !STEPS.has(step)) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  let visitorId = request.cookies.get(VISITOR_COOKIE)?.value ?? "";
  const isNewVisitor = !visitorId;
  if (isNewVisitor) visitorId = randomUUID();

  const userId = await currentUserId();
  if (userId && !isNewVisitor) await adoptVisitor(visitorId, userId);

  await trackEvent({
    type: event as BeaconEvent,
    userId,
    source: "web",
    metadata: {
      visitorId,
      // Trimmed hard: this is attacker-controlled text landing in a jsonb
      // column that admins read.
      path: String(body.path ?? "").slice(0, 200),
      newVisitor: isNewVisitor,
      ...(event === "onboarding_step_viewed" ? { step } : {}),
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
