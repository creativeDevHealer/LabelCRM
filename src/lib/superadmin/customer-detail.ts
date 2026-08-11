/**
 * §22 / §25 — everything the customer detail page shows.
 *
 * Server-only.
 */

import { adminDb } from "@/lib/superadmin/access";
import { loadCustomers, resolveStatus } from "@/lib/superadmin/queries";
import { listAuditEntries } from "@/lib/superadmin/audit";
import { listWorkspaceImpersonations } from "@/lib/superadmin/impersonation";
import type { AuditEntry, CustomerRow } from "@/lib/superadmin/types";

/** §25 "משתמשים" tab. */
export type WorkspaceUser = {
  userId: string;
  name: string;
  email: string;
  role: string;
  status: string;
  joinedAt: string;
  lastLoginAt: string | null;
  isOwner: boolean;
};

/** §25 "מנוי" tab. */
export type SubscriptionDetail = {
  plan: string;
  status: string;
  price: number | null;
  currency: string;
  trialStart: string | null;
  trialEnd: string | null;
  subscriptionStart: string | null;
  nextRenewal: string | null;
  cancelledAt: string | null;
  willRenew: boolean;
};

/** §25 "שימוש" tab. */
export type WorkspaceUsage = {
  contacts: number;
  pipelineItems: number;
  tasks: number;
  documents: number;
  whatsappMessages: number;
  aiRequests: number;
  lastActivityAt: string | null;
};

export type CustomerDetail = {
  customer: CustomerRow;
  users: WorkspaceUser[];
  subscription: SubscriptionDetail | null;
  usage: WorkspaceUsage;
  adminActivity: AuditEntry[];
  workspaceVisits: Awaited<ReturnType<typeof listWorkspaceImpersonations>>;
  disabledReason: string;
};

export async function loadCustomerDetail(
  teamId: string,
): Promise<CustomerDetail | null> {
  const db = adminDb();

  // The list query already computes every derived field the header needs
  // (§21 status, §31 health, contact counts) — recomputing them here would be
  // a second, subtly different implementation of the same rules.
  const customer = (await loadCustomers()).find((c) => c.teamId === teamId);
  if (!customer) return null;

  const [membershipsRes, subRes, statsRes, activityRes, teamRes] =
    await Promise.all([
      db
        .from("team_memberships")
        .select("user_id, role_id, joined_at")
        .eq("team_id", teamId),
      db
        .from("billing_subscriptions")
        .select(
          "plan_id, cadence, access_level, is_active, trial_active, will_renew, amount, currency, expires_at, trial_ends_at, cancelled_at, created_at, purchased_by_user_id, team_id",
        )
        .eq("team_id", teamId)
        .maybeSingle(),
      db.rpc("super_admin_workspace_stats"),
      db
        .from("team_activity_summary")
        .select("last_activity_at")
        .eq("team_id", teamId)
        .maybeSingle<{ last_activity_at: string | null }>(),
      db
        .from("teams")
        .select("disabled_reason")
        .eq("id", teamId)
        .maybeSingle<{ disabled_reason: string | null }>(),
    ]);

  const memberships = (membershipsRes.data ?? []) as {
    user_id: string;
    role_id: string | null;
    joined_at: string;
  }[];
  const memberIds = memberships.map((m) => m.user_id);

  const [profilesRes, rolesRes, loginsRes] = await Promise.all([
    memberIds.length
      ? db
          .from("profiles")
          .select("id, full_name, email")
          .in("id", memberIds)
      : Promise.resolve({ data: [] }),
    db
      .from("team_roles")
      .select("id, name")
      .in(
        "id",
        memberships.map((m) => m.role_id).filter((r): r is string => !!r),
      ),
    // §25 "Last Login" — activity_log is the existing login breadcrumb table.
    memberIds.length
      ? db
          .from("activity_log")
          .select("workspace_user_id, created_at")
          .in("workspace_user_id", memberIds)
          .eq("status", "success")
          .order("created_at", { ascending: false })
          .limit(500)
      : Promise.resolve({ data: [] }),
  ]);

  const profiles = new Map(
    ((profilesRes.data ?? []) as {
      id: string;
      full_name: string | null;
      email: string | null;
    }[]).map((p) => [p.id, p]),
  );
  const roles = new Map(
    ((rolesRes.data ?? []) as { id: string; name: string }[]).map((r) => [
      r.id,
      r.name,
    ]),
  );

  // The query returns logins newest-first, so the first row per user is their
  // most recent one.
  const lastLogin = new Map<string, string>();
  for (const row of (loginsRes.data ?? []) as {
    workspace_user_id: string;
    created_at: string;
  }[]) {
    if (!lastLogin.has(row.workspace_user_id)) {
      lastLogin.set(row.workspace_user_id, row.created_at);
    }
  }

  const users: WorkspaceUser[] = memberships
    .map((m) => {
      const p = profiles.get(m.user_id);
      const isOwner = m.user_id === customer.ownerUserId;
      return {
        userId: m.user_id,
        name: p?.full_name ?? "",
        email: p?.email ?? "",
        role: isOwner ? "בעלים" : (m.role_id && roles.get(m.role_id)) || "חבר/ה",
        // A membership row is the definition of an active member; pending
        // invitations live in team_invitations and never reach this list.
        status: "פעיל",
        joinedAt: m.joined_at,
        lastLoginAt: lastLogin.get(m.user_id) ?? null,
        isOwner,
      };
    })
    .sort((a, b) => Number(b.isOwner) - Number(a.isOwner));

  const subRow = subRes.data as
    | {
        plan_id: string | null;
        cadence: string | null;
        access_level: string | null;
        is_active: boolean | null;
        trial_active: boolean | null;
        will_renew: boolean | null;
        amount: number | null;
        currency: string | null;
        expires_at: string | null;
        trial_ends_at: string | null;
        cancelled_at: string | null;
        created_at: string;
        purchased_by_user_id: string | null;
        team_id: string;
      }
    | null;

  const subscription: SubscriptionDetail | null = subRow
    ? {
        plan: subRow.plan_id ?? "",
        status: resolveStatus({
          ...subRow,
          updated_at: subRow.created_at,
        }),
        price: subRow.amount,
        currency: subRow.currency ?? "ILS",
        // The trial's start isn't stored separately — the subscription row is
        // created at checkout, which is when the trial began.
        trialStart: subRow.trial_ends_at ? subRow.created_at : null,
        trialEnd: subRow.trial_ends_at,
        subscriptionStart: subRow.created_at,
        nextRenewal: subRow.will_renew ? subRow.expires_at : null,
        cancelledAt: subRow.cancelled_at,
        willRenew: subRow.will_renew === true,
      }
    : null;

  const stats = ((statsRes.data ?? []) as {
    team_id: string;
    contacts_count: number;
    tasks_count: number;
    pipeline_items_count: number;
    documents_count: number;
    whatsapp_messages: number;
    ai_requests: number;
  }[]).find((s) => s.team_id === teamId);

  const [adminActivity, workspaceVisits] = await Promise.all([
    listAuditEntries({ teamId, limit: 100 }),
    listWorkspaceImpersonations(teamId),
  ]);

  return {
    customer,
    users,
    subscription,
    usage: {
      contacts: stats?.contacts_count ?? 0,
      pipelineItems: stats?.pipeline_items_count ?? 0,
      tasks: stats?.tasks_count ?? 0,
      documents: stats?.documents_count ?? 0,
      whatsappMessages: stats?.whatsapp_messages ?? 0,
      aiRequests: stats?.ai_requests ?? 0,
      lastActivityAt: activityRes.data?.last_activity_at ?? null,
    },
    adminActivity,
    workspaceVisits,
    disabledReason: teamRes.data?.disabled_reason ?? "",
  };
}
