/**
 * §27–§30 — global system announcements.
 *
 * Two audiences for this module:
 *   · the Super Admin console (list / create / edit / delete), and
 *   · the customer dashboard, which asks `activeAnnouncementFor` on every
 *     render to decide whether to show a banner.
 *
 * The customer-facing path runs with the service-role client because the
 * `announcements` table is RLS-locked with no read policy. Targeting is
 * evaluated server-side rather than shipped to the browser: an announcement
 * aimed at "cancelled customers" would otherwise leak its existence — and its
 * text — to everyone.
 *
 * Server-only.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { adminDb } from "@/lib/superadmin/access";
import { normaliseCtaUrl } from "@/lib/superadmin/cta-url";
import type {
  Announcement,
  AnnouncementAudience,
  AnnouncementStatus,
} from "@/lib/superadmin/types";

type Row = {
  id: string;
  internal_name: string;
  message: string;
  cta_text: string;
  cta_url: string;
  starts_at: string | null;
  ends_at: string | null;
  allow_dismiss: boolean;
  audience: AnnouncementAudience;
  audience_plans: string[] | null;
  audience_team_ids: string[] | null;
  status: AnnouncementStatus;
  view_count: number;
  dismiss_count: number;
  created_at: string;
};

function toAnnouncement(r: Row): Announcement {
  return {
    id: r.id,
    internalName: r.internal_name,
    message: r.message,
    ctaText: r.cta_text,
    ctaUrl: r.cta_url,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    allowDismiss: r.allow_dismiss,
    audience: r.audience,
    audiencePlans: r.audience_plans ?? [],
    audienceTeamIds: r.audience_team_ids ?? [],
    status: r.status,
    viewCount: r.view_count,
    dismissCount: r.dismiss_count,
    createdAt: r.created_at,
  };
}

const SELECT =
  "id, internal_name, message, cta_text, cta_url, starts_at, ends_at, allow_dismiss, audience, audience_plans, audience_team_ids, status, view_count, dismiss_count, created_at";

/** §27 — the console's announcements table. */
export async function listAnnouncements(): Promise<Announcement[]> {
  const { data } = await adminDb()
    .from("announcements")
    .select(SELECT)
    .order("created_at", { ascending: false });
  return ((data ?? []) as Row[]).map(toAnnouncement);
}

export async function getAnnouncement(
  id: string,
): Promise<Announcement | null> {
  const { data } = await adminDb()
    .from("announcements")
    .select(SELECT)
    .eq("id", id)
    .maybeSingle<Row>();
  return data ? toAnnouncement(data) : null;
}

export type AnnouncementInput = {
  internalName: string;
  message: string;
  ctaText: string;
  ctaUrl: string;
  startsAt: string | null;
  endsAt: string | null;
  allowDismiss: boolean;
  audience: AnnouncementAudience;
  audiencePlans: string[];
  audienceTeamIds: string[];
  status: AnnouncementStatus;
};

export async function createAnnouncement(
  input: AnnouncementInput,
  createdBy: string,
): Promise<{ id?: string; error?: string }> {
  const { data, error } = await adminDb()
    .from("announcements")
    .insert({
      internal_name: input.internalName,
      message: input.message,
      cta_text: input.ctaText,
      cta_url: input.ctaUrl,
      starts_at: input.startsAt,
      ends_at: input.endsAt,
      allow_dismiss: input.allowDismiss,
      audience: input.audience,
      audience_plans: input.audiencePlans,
      audience_team_ids: input.audienceTeamIds,
      status: input.status,
      created_by: createdBy,
    })
    .select("id")
    .single<{ id: string }>();
  if (error) return { error: error.message };
  return { id: data.id };
}

export async function updateAnnouncement(
  id: string,
  input: AnnouncementInput,
): Promise<{ error?: string }> {
  const { error } = await adminDb()
    .from("announcements")
    .update({
      internal_name: input.internalName,
      message: input.message,
      cta_text: input.ctaText,
      cta_url: input.ctaUrl,
      starts_at: input.startsAt,
      ends_at: input.endsAt,
      allow_dismiss: input.allowDismiss,
      audience: input.audience,
      audience_plans: input.audiencePlans,
      audience_team_ids: input.audienceTeamIds,
      status: input.status,
    })
    .eq("id", id);
  return error ? { error: error.message } : {};
}

export async function deleteAnnouncement(
  id: string,
): Promise<{ error?: string }> {
  const { error } = await adminDb().from("announcements").delete().eq("id", id);
  return error ? { error: error.message } : {};
}

/* ========================================================================== */
/* §30 — customer-facing banner                                               */
/* ========================================================================== */

export type ActiveAnnouncement = {
  id: string;
  message: string;
  ctaText: string;
  ctaUrl: string;
  allowDismiss: boolean;
};

/**
 * The announcement to show this user right now, or null.
 *
 * Runs on every dashboard render, so it is deliberately cheap: one indexed read
 * of published announcements (there are rarely more than a handful live at
 * once), one read of this user's dismissals, and — only when a plan/status
 * audience is actually in play — one subscription lookup.
 *
 * Returns the OLDEST matching announcement rather than the newest, so a banner
 * that has been up for a week isn't permanently buried by a newer one. Only one
 * banner shows at a time; stacking them would push the whole app down the page.
 */
export async function activeAnnouncementFor(opts: {
  userId: string;
  teamId: string | null;
}): Promise<ActiveAnnouncement | null> {
  const db = tryCreateAdminClient();
  if (!db || !opts.userId) return null;

  const nowIso = new Date().toISOString();
  const { data } = await db
    .from("announcements")
    .select(SELECT)
    .eq("status", "published")
    .or(`starts_at.is.null,starts_at.lte.${nowIso}`)
    .or(`ends_at.is.null,ends_at.gte.${nowIso}`)
    .order("created_at", { ascending: true })
    .limit(20);

  const candidates = ((data ?? []) as Row[]).map(toAnnouncement);
  if (candidates.length === 0) return null;

  const { data: dismissed } = await db
    .from("announcement_dismissals")
    .select("announcement_id")
    .eq("user_id", opts.userId)
    .in(
      "announcement_id",
      candidates.map((a) => a.id),
    );
  const dismissedIds = new Set(
    ((dismissed ?? []) as { announcement_id: string }[]).map(
      (d) => d.announcement_id,
    ),
  );

  const remaining = candidates.filter((a) => !dismissedIds.has(a.id));
  if (remaining.length === 0) return null;

  // Only pay for the subscription read when some remaining announcement
  // actually targets by status or plan.
  const needsSubscription = remaining.some(
    (a) => a.audience !== "everyone" && a.audience !== "specific",
  );
  let plan = "";
  let trial = false;
  let paying = false;
  let cancelled = false;
  if (needsSubscription && opts.teamId) {
    const { data: sub } = await db
      .from("billing_subscriptions")
      .select("plan_id, access_level, is_active, trial_active, will_renew, cancelled_at")
      .eq("team_id", opts.teamId)
      .maybeSingle<{
        plan_id: string | null;
        access_level: string | null;
        is_active: boolean | null;
        trial_active: boolean | null;
        will_renew: boolean | null;
        cancelled_at: string | null;
      }>();
    plan = sub?.plan_id ?? "";
    trial = sub?.trial_active === true;
    cancelled = sub?.will_renew === false && Boolean(sub?.cancelled_at);
    paying =
      sub?.access_level === "active" && sub?.is_active === true && !trial;
  }

  const match = remaining.find((a) => {
    switch (a.audience) {
      case "everyone":
        return true;
      case "trial":
        return trial;
      case "paying":
        return paying;
      case "cancelled":
        return cancelled;
      case "by_plan":
        return a.audiencePlans.includes(plan);
      case "specific":
        return opts.teamId ? a.audienceTeamIds.includes(opts.teamId) : false;
    }
  });
  if (!match) return null;

  // §27's "Views" column. First-seen only — the primary key makes a repeat
  // render a no-op, so the counter measures reach rather than page loads.
  void recordAnnouncementView(match.id, opts.userId);

  return {
    id: match.id,
    message: match.message,
    ctaText: match.ctaText,
    // Normalised again on the way out, not only on the way in: rows saved
    // before the write-side fix still hold a scheme-less value like
    // "evolize.io", which an <a href> would resolve against uselabel.io. This
    // repairs them in place of a data migration, and keeps the banner correct
    // no matter how a row got into the table.
    ctaUrl: normaliseCtaUrl(match.ctaUrl),
    allowDismiss: match.allowDismiss,
  };
}

async function recordAnnouncementView(
  announcementId: string,
  userId: string,
): Promise<void> {
  try {
    const db = tryCreateAdminClient();
    if (!db) return;
    const { data } = await db
      .from("announcement_views")
      .upsert(
        { announcement_id: announcementId, user_id: userId },
        { onConflict: "announcement_id,user_id", ignoreDuplicates: true },
      )
      .select("announcement_id");
    // `ignoreDuplicates` returns no rows when the view already existed, so a
    // returned row is exactly a first sighting.
    if ((data?.length ?? 0) > 0) {
      await db.rpc("increment_announcement_counter", {
        p_id: announcementId,
        p_column: "view_count",
      });
    }
  } catch {
    // Best-effort — a counter is never worth failing a page render.
  }
}

/** §30 — the user clicked ✕. */
export async function dismissAnnouncement(
  announcementId: string,
  userId: string,
): Promise<{ error?: string }> {
  const db = tryCreateAdminClient();
  if (!db) return { error: "unavailable" };
  const { data, error } = await db
    .from("announcement_dismissals")
    .upsert(
      { announcement_id: announcementId, user_id: userId },
      { onConflict: "announcement_id,user_id", ignoreDuplicates: true },
    )
    .select("announcement_id");
  if (error) return { error: error.message };
  if ((data?.length ?? 0) > 0) {
    await db.rpc("increment_announcement_counter", {
      p_id: announcementId,
      p_column: "dismiss_count",
    });
  }
  return {};
}
