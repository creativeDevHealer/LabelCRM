/**
 * Personal vs Team AI insights — server-side data access.
 *
 *   - `insightViewer()`              who is asking, in which team.
 *   - `canViewTeamAiInsightsIn()`    the Team-insights permission check the
 *                                    server actions enforce (same rule RLS
 *                                    applies to the stored rows).
 *   - `resolvePersonalSlice()`       which roster rows / names / emails are
 *                                    "me" for the personal data slice.
 *   - `supabaseInsightStore`         the `ai_insights` table behind
 *                                    lib/ai/insight-store's reuse logic.
 *
 * Server-only (imports the cookie-bound Supabase client).
 */

import { createClient } from "@/lib/supabase/server";
import {
  getCurrentTeam,
  getMyTeamPermissions,
  listTeamMemberIdentities,
  type Team,
} from "@/lib/db/teams";
import { canViewTeamAiInsights } from "@/lib/permissions/types";
import type { PersonalSlice } from "@/lib/dashboard/personal-slice";
import type {
  InsightRowKey,
  InsightStore,
  StoredInsight,
} from "@/lib/ai/insight-store";

export type InsightViewer = {
  userId: string;
  email: string;
  team: Team;
};

/** The signed-in user + their current team, or null. */
export async function insightViewer(): Promise<InsightViewer | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (!userId) return null;
  const team = await getCurrentTeam();
  if (!team) return null;
  const email =
    typeof data?.claims?.email === "string" ? data.claims.email : "";
  return { userId, email, team };
}

/**
 * May the current user see / generate Team AI insights in `teamId`?
 *
 * The database helper is the source of truth — it is what the RLS policies on
 * `ai_insights` call, and it also covers Super Admin impersonation the same
 * way the rest of the data does. If it isn't there yet (migration not pushed)
 * the same rule is evaluated from the role permissions the layout already
 * resolves: owner, or a role holding `view_team_ai_insights`.
 */
export async function canViewTeamAiInsightsIn(teamId: string): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("can_view_team_ai_insights", {
      p_team_id: teamId,
    });
    if (!error && typeof data === "boolean") return data;
  } catch {
    // fall through to the app-level rule
  }
  const perms = await getMyTeamPermissions();
  return perms.teamId === teamId && canViewTeamAiInsights(perms);
}

/** Convenience: the check for the CURRENT team. */
export async function canViewTeamAiInsightsHere(): Promise<boolean> {
  const team = await getCurrentTeam();
  return team ? canViewTeamAiInsightsIn(team.id) : false;
}

/**
 * The viewer's identities inside the team, for matching assignee fields:
 * roster rows (team_members, keyed by the OWNER's workspace) linked to the
 * account or carrying its email, plus the profile name.
 */
export async function resolvePersonalSlice(
  viewer: InsightViewer,
): Promise<PersonalSlice> {
  const supabase = await createClient();
  const email = viewer.email.trim().toLowerCase();
  const names: string[] = [];
  const emails: string[] = email ? [email] : [];
  const memberIds: string[] = [];

  try {
    const identities = await listTeamMemberIdentities(viewer.team.id);
    const me = identities.find((i) => i.userId === viewer.userId);
    if (me?.fullName) names.push(me.fullName);
    if (me?.email) emails.push(me.email);
  } catch {
    // names from the roster below still apply
  }

  type RosterRow = {
    id: string;
    full_name: string | null;
    email: string | null;
    user_id?: string | null;
  };
  let roster: RosterRow[] = [];
  const full = await supabase
    .from("team_members")
    .select("id, full_name, email, user_id")
    .eq("workspace_user_id", viewer.team.ownerUserId);
  if (!full.error && full.data) {
    roster = full.data as RosterRow[];
  } else {
    // Pre-spec-11 databases have no team_members.user_id.
    const base = await supabase
      .from("team_members")
      .select("id, full_name, email")
      .eq("workspace_user_id", viewer.team.ownerUserId);
    roster = (base.data as RosterRow[] | null) ?? [];
  }
  const knownEmails = new Set(emails.map((e) => e.trim().toLowerCase()));
  for (const r of roster) {
    const rowEmail = (r.email ?? "").trim().toLowerCase();
    const mine =
      (r.user_id && r.user_id === viewer.userId) ||
      (!!rowEmail && knownEmails.has(rowEmail));
    if (!mine) continue;
    memberIds.push(r.id);
    if (r.full_name?.trim()) names.push(r.full_name);
  }

  return { userId: viewer.userId, memberIds, names, emails };
}

/* ===========================================================================
 * `ai_insights` store
 * ========================================================================= */

type InsightRow = {
  input_hash: string;
  content: unknown;
  updated_at: string;
};

export const supabaseInsightStore: InsightStore = {
  async read<T>(key: InsightRowKey): Promise<StoredInsight<T> | null> {
    const supabase = await createClient();
    let q = supabase
      .from("ai_insights")
      .select("input_hash, content, updated_at")
      .eq("team_id", key.teamId)
      .eq("scope", key.scope)
      .eq("kind", key.kind)
      .eq("subject_key", key.subjectKey);
    // Personal rows are per user — RLS also hides everyone else's.
    q = key.scope === "personal" ? q.eq("user_id", key.userId) : q.is("user_id", null);
    const { data, error } = await q.maybeSingle<InsightRow>();
    if (error || !data) return null;
    return {
      inputHash: data.input_hash,
      content: data.content as T,
      updatedAt: data.updated_at,
    };
  },

  async write<T>(
    key: InsightRowKey,
    inputHash: string,
    content: T,
  ): Promise<boolean> {
    const supabase = await createClient();
    const { error } = await supabase.from("ai_insights").upsert(
      {
        team_id: key.teamId,
        scope: key.scope,
        user_id: key.scope === "personal" ? key.userId : null,
        kind: key.kind,
        subject_key: key.subjectKey,
        input_hash: inputHash,
        content,
        // The update trigger stamps updated_at on conflict; set it on insert
        // too so the refresh cooldown reads the generation time either way.
        updated_at: new Date().toISOString(),
      },
      { onConflict: "team_id,scope,user_key,kind,subject_key" },
    );
    return !error;
  },
};
