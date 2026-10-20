/**
 * §6 / §34 — Super Admin action logging and the audit log reader.
 *
 * "Any meaningful action performed by a Super Admin must be logged in the
 * backend. […] The goal is that if something happens inside a customer
 * account, the Label team can investigate what happened later."
 *
 * Every mutating server action in /admin calls `logAdminAction` before
 * returning. Writes are best-effort by design: an audit write that threw would
 * roll a completed customer change into a silent failure, which is worse than a
 * missing log line. Failures are reported to the server console so they surface
 * in monitoring.
 *
 * Server-only.
 */

import { adminDb, requestContext } from "@/lib/superadmin/access";
import type { AuditEntry } from "@/lib/superadmin/types";

export type AuditAction =
  | "super_admin_login"
  | "super_admin_logout"
  | "view_workspace"
  | "exit_workspace"
  | "login_as_admin"
  | "edit_customer"
  | "change_subscription"
  | "change_plan"
  | "extend_trial"
  | "cancel_subscription"
  | "change_owner"
  | "disable_workspace"
  | "enable_workspace"
  | "set_test_workspace"
  | "create_announcement"
  | "edit_announcement"
  | "delete_announcement"
  | "publish_announcement";

export async function logAdminAction(entry: {
  adminUserId: string;
  adminEmail: string;
  action: AuditAction;
  teamId?: string | null;
  teamName?: string;
  targetUserId?: string | null;
  targetUserEmail?: string;
  objectType?: string;
  objectId?: string;
  /** §34 "Before → After". Pass only the fields that changed. */
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const { ipAddress } = await requestContext();
    await adminDb()
      .from("super_admin_audit_log")
      .insert({
        admin_user_id: entry.adminUserId,
        admin_email: entry.adminEmail,
        team_id: entry.teamId ?? null,
        team_name: entry.teamName ?? "",
        target_user_id: entry.targetUserId ?? null,
        target_user_email: entry.targetUserEmail ?? "",
        action: entry.action,
        object_type: entry.objectType ?? "",
        object_id: entry.objectId ?? "",
        before_value: entry.before ?? null,
        after_value: entry.after ?? null,
        metadata: entry.metadata ?? {},
        ip_address: ipAddress,
      });
  } catch (err) {
    console.error(
      "super admin audit write failed",
      entry.action,
      err instanceof Error ? err.message : err,
    );
  }
}

export type AuditFilters = {
  teamId?: string;
  adminEmail?: string;
  action?: string;
  from?: string;
  to?: string;
  limit?: number;
};

/** §34 — the audit log table, newest first. */
export async function listAuditEntries(
  filters: AuditFilters = {},
): Promise<AuditEntry[]> {
  let q = adminDb()
    .from("super_admin_audit_log")
    .select(
      "id, created_at, admin_email, team_id, team_name, target_user_email, action, object_type, object_id, before_value, after_value, metadata, ip_address",
    )
    .order("created_at", { ascending: false })
    .limit(filters.limit ?? 300);

  if (filters.teamId) q = q.eq("team_id", filters.teamId);
  if (filters.adminEmail) q = q.eq("admin_email", filters.adminEmail);
  if (filters.action) q = q.eq("action", filters.action);
  if (filters.from) q = q.gte("created_at", `${filters.from}T00:00:00.000Z`);
  if (filters.to) q = q.lte("created_at", `${filters.to}T23:59:59.999Z`);

  const { data } = await q;
  return (data ?? []).map((r) => ({
    id: r.id as string,
    createdAt: r.created_at as string,
    adminEmail: r.admin_email as string,
    teamId: (r.team_id as string | null) ?? null,
    teamName: r.team_name as string,
    targetUserEmail: r.target_user_email as string,
    action: r.action as string,
    objectType: r.object_type as string,
    objectId: r.object_id as string,
    beforeValue: r.before_value,
    afterValue: r.after_value,
    metadata: (r.metadata as Record<string, unknown>) ?? {},
    ipAddress: r.ip_address as string,
  }));
}

/** Distinct admin emails that appear in the log — powers the filter dropdown
 *  without hard-coding the §3 list (revoked admins still need to be findable). */
export async function listAuditAdmins(): Promise<string[]> {
  const { data } = await adminDb()
    .from("super_admin_audit_log")
    .select("admin_email")
    .order("created_at", { ascending: false })
    .limit(1000);
  return [...new Set((data ?? []).map((r) => r.admin_email as string))]
    .filter(Boolean)
    .sort();
}
