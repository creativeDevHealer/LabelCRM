/**
 * §23 View Workspace (read-only) / §24 Login as Admin (read-write).
 *
 * Entering a customer workspace opens a `super_admin_impersonations` row and
 * points the ordinary team cookie at that team. From there the customer UI runs
 * unchanged — the admin simply *is* scoped to that team, because the migration
 * folded an impersonation branch into `readable_team_ids` / `writable_team_ids`,
 * the two helpers every team RLS policy already goes through.
 *
 * Why not a service-role bypass in the DAL: it would mean auditing ~40 query
 * helpers for scope leaks and would make read-only mode a UI convention. With
 * the RLS branch, `mode = 'view'` is absent from `writable_team_ids`, so
 * Postgres itself refuses an admin's write. §23's "The admin must not be able
 * to change data" is enforced one layer below anything the console renders.
 *
 * Server-only.
 */

import { cookies } from "next/headers";
import { cache } from "react";
import { adminDb } from "@/lib/superadmin/access";
import { createClient } from "@/lib/supabase/server";
import { CURRENT_TEAM_COOKIE, COOKIE_MAX_AGE_DAYS } from "@/lib/db/teams";

export type ImpersonationMode = "view" | "admin";

/** Sessions auto-expire so a forgotten browser tab can't hold standing write
 *  access to a customer's CRM overnight. */
const SESSION_HOURS = 2;

export type ActiveImpersonation = {
  id: string;
  teamId: string;
  teamName: string;
  mode: ImpersonationMode;
  startedAt: string;
  expiresAt: string;
};

/**
 * The impersonation the CURRENT user is inside, if any.
 *
 * Read by the customer-facing dashboard layout to render the §23/§24 banner,
 * so it runs on every dashboard request for every user. It returns null
 * immediately when the service-role key is absent, and is request-cached.
 */
export const getActiveImpersonation = cache(
  async (userId: string): Promise<ActiveImpersonation | null> => {
    if (!userId) return null;
    let db;
    try {
      db = adminDb();
    } catch {
      return null;
    }

    const { data } = await db
      .from("super_admin_impersonations")
      .select("id, team_id, mode, started_at, expires_at, teams(name)")
      .eq("admin_user_id", userId)
      .is("ended_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle<{
        id: string;
        team_id: string;
        mode: ImpersonationMode;
        started_at: string;
        expires_at: string;
        teams: { name: string } | { name: string }[] | null;
      }>();
    if (!data) return null;

    // PostgREST returns an embedded to-one relation as an object, but the
    // generated types widen it to an array — normalise both shapes.
    const team = Array.isArray(data.teams) ? data.teams[0] : data.teams;
    return {
      id: data.id,
      teamId: data.team_id,
      teamName: team?.name ?? "",
      mode: data.mode,
      startedAt: data.started_at,
      expiresAt: data.expires_at,
    };
  },
);

/**
 * The impersonation the signed-in caller is inside, resolving the user from the
 * session rather than taking an id.
 *
 * Exists for the billing gate, which needs to ask "is this an admin inside a
 * customer workspace?" without already knowing who is calling. Request-cached
 * on both layers, so the several gated paths in one render share one query.
 */
export const currentImpersonation = cache(
  async (): Promise<ActiveImpersonation | null> => {
    try {
      const supabase = await createClient();
      const { data } = await supabase.auth.getClaims();
      const userId = data?.claims?.sub;
      if (!userId) return null;
      return await getActiveImpersonation(userId);
    } catch {
      return null;
    }
  },
);

/**
 * Enter a customer workspace.
 *
 * Any previous session is closed first: the partial unique index allows only
 * one open row per admin, and being scoped to two customer workspaces at once
 * would make the audit trail ambiguous about which one an action touched.
 */
export async function startImpersonation(opts: {
  adminUserId: string;
  teamId: string;
  mode: ImpersonationMode;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = adminDb();

  await db
    .from("super_admin_impersonations")
    .update({ ended_at: new Date().toISOString() })
    .eq("admin_user_id", opts.adminUserId)
    .is("ended_at", null);

  const { error } = await db.from("super_admin_impersonations").insert({
    admin_user_id: opts.adminUserId,
    team_id: opts.teamId,
    mode: opts.mode,
    expires_at: new Date(Date.now() + SESSION_HOURS * 3_600_000).toISOString(),
  });
  if (error) return { ok: false, error: error.message };

  // Point the ordinary team switcher at the customer's team. `getCurrentTeam()`
  // resolves it because the migration widened `user_is_team_member` to include
  // impersonated teams.
  const jar = await cookies();
  jar.set(CURRENT_TEAM_COOKIE, opts.teamId, {
    path: "/",
    sameSite: "lax",
    maxAge: COOKIE_MAX_AGE_DAYS * 24 * 3600,
  });

  return { ok: true };
}

/**
 * Leave the customer workspace (§23 "יציאה" / the §24 banner's exit).
 *
 * Restores the admin's own team so the dashboard doesn't land on a workspace
 * they no longer have access to. Falls back to clearing the cookie, which makes
 * `getCurrentTeam()` resolve their owned team.
 */
export async function endImpersonation(adminUserId: string): Promise<void> {
  const db = adminDb();
  await db
    .from("super_admin_impersonations")
    .update({ ended_at: new Date().toISOString() })
    .eq("admin_user_id", adminUserId)
    .is("ended_at", null);

  const { data: own } = await db
    .from("teams")
    .select("id")
    .eq("owner_user_id", adminUserId)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ id: string }>();

  const jar = await cookies();
  if (own) {
    jar.set(CURRENT_TEAM_COOKIE, own.id, {
      path: "/",
      sameSite: "lax",
      maxAge: COOKIE_MAX_AGE_DAYS * 24 * 3600,
    });
  } else {
    jar.delete(CURRENT_TEAM_COOKIE);
  }
}

/** §25 "פעילות אדמין" — impersonation history for one workspace. */
export async function listWorkspaceImpersonations(
  teamId: string,
  limit = 50,
): Promise<
  {
    id: string;
    adminEmail: string;
    mode: ImpersonationMode;
    startedAt: string;
    endedAt: string | null;
  }[]
> {
  const { data } = await adminDb()
    .from("super_admin_impersonations")
    .select("id, admin_user_id, mode, started_at, ended_at")
    .eq("team_id", teamId)
    .order("started_at", { ascending: false })
    .limit(limit);
  if (!data?.length) return [];

  // Resolve admin emails from the audit log rather than auth.users: the log
  // already denormalises them, and it avoids an admin-API call per row.
  const { data: emails } = await adminDb()
    .from("super_admin_audit_log")
    .select("admin_user_id, admin_email")
    .in("admin_user_id", [...new Set(data.map((r) => r.admin_user_id))]);
  const emailById = new Map(
    (emails ?? []).map((r) => [r.admin_user_id as string, r.admin_email as string]),
  );

  return data.map((r) => ({
    id: r.id as string,
    adminEmail: emailById.get(r.admin_user_id as string) ?? "",
    mode: r.mode as ImpersonationMode,
    startedAt: r.started_at as string,
    endedAt: (r.ended_at as string | null) ?? null,
  }));
}
