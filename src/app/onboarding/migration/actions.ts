"use server";

import { createClient } from "@/lib/supabase/server";
import { updateCurrentProfile } from "@/lib/db/profile";
import { createContacts, type ContactInput } from "@/lib/db/contacts";
import { listContactStatuses } from "@/lib/db/contact-statuses";
import { resolveImportedStatuses } from "@/lib/contact-status-resolve";
import { upsertSystemSettings } from "@/lib/db/settings";
import { notifySignupCompleted } from "@/lib/marketing/subscribe-webhook";
import { attributionFromCookies } from "@/lib/tracking/landing-attribution-server";
import { headers } from "next/headers";
import { requestSignals } from "@/lib/tracking/meta/capi";
import { trackEvent } from "@/lib/analytics/events";
import { getCurrentTeamId } from "@/lib/db/teams";

export type OnboardingPayload = {
  fullName: string;
  company: string;
  occupation: string;
  occupationOther: string;
  clientVolume: string;
  mainGoal: string;
  leadSources: string[];
  /** Contacts parsed from the migration spreadsheet (optional — the user
   *  can skip the upload). Bulk-created after the profile is written. */
  contacts?: ContactInput[];
};

export type MigrationResult =
  | { error: string }
  | { importedContacts?: number }
  | undefined;

/**
 * Final onboarding step. Writes the entire draft (collected in localStorage
 * across steps 1–3) to the profiles row, marks onboarding complete, and
 * mirrors the flag to user_metadata so the middleware can route without an
 * extra database round-trip per request.
 *
 * Returns undefined on success so the caller can clear the local draft and
 * navigate to /onboarding/processing.
 */
export async function completeOnboarding(
  payload: OnboardingPayload,
): Promise<MigrationResult> {
  const fullName = payload.fullName.trim();
  const company = payload.company.trim();
  const occupation = payload.occupation.trim();
  const occupationOther = payload.occupationOther.trim();
  const clientVolume = payload.clientVolume.trim();
  const mainGoal = payload.mainGoal.trim();
  const leadSources = payload.leadSources.map((s) => s.trim()).filter(Boolean);

  if (!fullName) return { error: "יש להזין שם מלא" };
  if (!company) return { error: "יש להזין שם עסק / חברה" };
  if (!occupation) return { error: "יש לבחור תחום עיסוק" };
  if (occupation === "other" && !occupationOther) {
    return { error: "יש לרשום את תחום העיסוק" };
  }
  if (!clientVolume) return { error: "יש לבחור כמות לקוחות" };
  if (!mainGoal) return { error: "יש לבחור מטרה מרכזית" };
  if (leadSources.length === 0) {
    return { error: "יש לבחור לפחות מקור אחד של לידים" };
  }

  // Capture who this is and whether they were ALREADY onboarded, before the
  // write below flips the flag. The marketing hook fires only on the
  // false → true transition, so re-submitting this step cannot send a second
  // signup event.
  const authClient = await createClient();
  const { data: authData } = await authClient.auth.getUser();
  const userId = authData.user?.id ?? null;
  let alreadyOnboarded = false;
  if (userId) {
    const { data: priorProfile } = await authClient
      .from("profiles")
      .select("onboarding_completed")
      .eq("id", userId)
      .maybeSingle<{ onboarding_completed: boolean | null }>();
    alreadyOnboarded = priorProfile?.onboarding_completed === true;
  }

  // 1) Source of truth: profiles table — single write for all onboarding data.
  const { error: profileErr } = await updateCurrentProfile({
    full_name: fullName,
    company_name: company,
    occupation,
    occupation_other: occupation === "other" ? occupationOther : null,
    client_volume: clientVolume,
    main_goal: mainGoal,
    lead_sources: leadSources,
    onboarding_completed: true,
  });
  if (profileErr) return { error: profileErr };

  // 1b) Mirror the business name into the team's system_settings row. The
  //     team was created by the signup trigger BEFORE this profile existed,
  //     so it is still named "Team" and its settings row is blank — this is
  //     the write that gives both their real value. Setting `companyName`
  //     also renames the team (sync_team_name_from_settings trigger), which
  //     is what the header switcher displays.
  //
  //     Best-effort: onboarding is already committed to `profiles` above, so
  //     a failure here must not strand the user on this step.
  const settingsRes = await upsertSystemSettings({ companyName: company });
  if (settingsRes.error) {
    console.error("[onboarding] system_settings seed failed", settingsRes.error);
  }

  // 2) Fast-path cache: user_metadata (read by proxy on every request)
  const supabase = await createClient();
  const { error: metaErr } = await supabase.auth.updateUser({
    data: { onboarding_completed: true },
  });
  if (metaErr) return { error: metaErr.message };

  // updateUser persists the new metadata to the user record but does NOT
  // re-issue the access token in the cookie. Without this refresh, the
  // very next request's middleware reads the stale JWT (still says
  // onboarding_completed: false) and bounces /dashboard → /onboarding
  // forever. refreshSession exchanges the refresh token for a fresh
  // access+refresh pair carrying the updated user_metadata; the new
  // cookies are written via the server client's setAll callback.
  const { error: refreshErr } = await supabase.auth.refreshSession();
  if (refreshErr) return { error: refreshErr.message };

  // §41 onboarding_completed — the funnel's "סיימו Onboarding" stage (§13).
  // Fired only on the first completion so re-entering the flow can't inflate
  // the stage above the signup count above it.
  if (!alreadyOnboarded) {
    await trackEvent({
      type: "onboarding_completed",
      userId: (await supabase.auth.getClaims()).data?.claims?.sub ?? null,
      teamId: await getCurrentTeamId(),
    });
  }

  // 2b) Marketing hook — the lead-stage event, fired here because this is the
  //     moment the user is fully registered but has NOT yet seen the paywall.
  //     Attribution comes from the landing cookies rather than a checkout
  //     session, which does not exist yet; that is the only way a visitor who
  //     never reaches checkout can still be attributed to a campaign.
  //
  //     Guarded on `alreadyOnboarded` so a re-submit cannot double-fire, and
  //     best-effort like every other marketing hook — onboarding is already
  //     committed above and must not fail on a webhook.
  if (userId && !alreadyOnboarded) {
    const signals = requestSignals(await headers());
    await notifySignupCompleted({
      userId,
      attribution: await attributionFromCookies(),
      clientIpAddress: signals.clientIpAddress,
      clientUserAgent: signals.clientUserAgent,
      occupation: occupation === "other" ? occupationOther : occupation,
      clientVolume,
      mainGoal,
      leadSources,
    });
  }

  // 3) Optional: bulk-import the contacts parsed from the migration
  //    spreadsheet. Best-effort — a failed import must NOT block the
  //    user from finishing onboarding (their profile is already saved),
  //    so we swallow the error and just report zero imported.
  const contacts = payload.contacts ?? [];
  if (contacts.length > 0) {
    const res = await createContacts(contacts);
    return { importedContacts: res.error ? 0 : res.created };
  }
  return { importedContacts: 0 };
}

/** Most status cells a preview looks at — a migration sheet is a few
 *  thousand rows; this only bounds what an arbitrary caller can send. */
const PREVIEW_MAX_ROWS = 20_000;

/**
 * Spec 8 §10 — tell the migration step, before anything is imported, how
 * many rows carry a status the team doesn't have. `createContacts` settles
 * each row against the team's statuses and sends those rows to the new-lead
 * status; this runs the same rule on the same list, so the notice matches
 * what the import will do. Worded like the contacts Excel import's notice,
 * in the future tense.
 */
export async function previewMigrationStatusesAction(
  statuses: string[],
): Promise<{ unknownStatuses: number; notice?: string }> {
  const given = (Array.isArray(statuses) ? statuses : [])
    .slice(0, PREVIEW_MAX_ROWS)
    .filter((s): s is string => typeof s === "string" && s.trim() !== "");
  if (given.length === 0) return { unknownStatuses: 0 };
  const { unknownCount, defaultStatus } = resolveImportedStatuses(
    given.map((status) => ({ status })),
    await listContactStatuses(),
  );
  if (unknownCount === 0) return { unknownStatuses: 0 };
  return {
    unknownStatuses: unknownCount,
    notice:
      unknownCount === 1
        ? `שורה אחת עם סטטוס לא מוכר תיקלט בסטטוס "${defaultStatus}"`
        : `${unknownCount} שורות עם סטטוס לא מוכר ייקלטו בסטטוס "${defaultStatus}"`,
  };
}
