"use server";

import { createClient } from "@/lib/supabase/server";
import { updateCurrentProfile } from "@/lib/db/profile";
import { createContacts, type ContactInput } from "@/lib/db/contacts";
import { upsertSystemSettings } from "@/lib/db/settings";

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
