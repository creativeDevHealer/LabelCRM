"use server";

/**
 * Super Admin server actions.
 *
 * EVERY action here starts with `requireSuperAdmin()`. Server actions are
 * publicly-callable POST endpoints — the console's UI never rendering a button
 * is not access control. And every mutating action ends with `logAdminAction`,
 * because §6 requires that "if something happens inside a customer account, the
 * Label team can investigate what happened later".
 */

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adminDb, requireSuperAdmin } from "@/lib/superadmin/access";
import { logAdminAction } from "@/lib/superadmin/audit";
import {
  endImpersonation,
  startImpersonation,
  type ImpersonationMode,
} from "@/lib/superadmin/impersonation";
import {
  filterCustomers,
  loadCustomers,
} from "@/lib/superadmin/queries";
import { trackEvent } from "@/lib/analytics/events";
import type { CustomerRow } from "@/lib/superadmin/types";

/* ========================================================================== */
/* §35 — global search                                                        */
/* ========================================================================== */

export async function searchCustomersAction(
  term: string,
): Promise<CustomerRow[]> {
  await requireSuperAdmin();
  const q = term.trim();
  if (q.length < 2) return [];
  return filterCustomers(await loadCustomers(), { search: q }).slice(0, 8);
}

/* ========================================================================== */
/* §23 / §24 — entering and leaving a customer workspace                      */
/* ========================================================================== */

/** Look up the workspace name for the audit entry, so the log stays readable
 *  after a workspace is renamed or deleted. */
async function teamName(teamId: string): Promise<string> {
  const { data } = await adminDb()
    .from("teams")
    .select("name")
    .eq("id", teamId)
    .maybeSingle<{ name: string }>();
  return data?.name ?? "";
}

export async function enterWorkspaceAction(
  teamId: string,
  mode: ImpersonationMode,
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const name = await teamName(teamId);

  const res = await startImpersonation({
    adminUserId: ctx.userId,
    teamId,
    mode,
  });
  if (!res.ok) return { error: res.error };

  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: mode === "admin" ? "login_as_admin" : "view_workspace",
    teamId,
    teamName: name,
    objectType: "workspace",
    objectId: teamId,
    metadata: { mode },
  });

  redirect("/dashboard");
}

export async function exitWorkspaceAction(): Promise<void> {
  const ctx = await requireSuperAdmin();
  await endImpersonation(ctx.userId);
  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: "exit_workspace",
  });
  redirect("/admin/customers");
}

/* ========================================================================== */
/* §26 — customer admin actions                                               */
/* ========================================================================== */

export type CustomerEdit = {
  businessName?: string;
  ownerName?: string;
  ownerEmail?: string;
  ownerPhone?: string;
};

/**
 * §26 — edit the administrative account information.
 *
 * The owner's email is changed in Supabase Auth as well as in `profiles`:
 * `profiles.email` is a display cache, and updating only that would leave the
 * customer signing in with an address the console says they no longer have.
 */
export async function updateCustomerAction(
  teamId: string,
  edit: CustomerEdit,
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const db = adminDb();

  const { data: team } = await db
    .from("teams")
    .select("id, name, owner_user_id")
    .eq("id", teamId)
    .maybeSingle<{ id: string; name: string; owner_user_id: string }>();
  if (!team) return { error: "החברה לא נמצאה" };

  const { data: profile } = await db
    .from("profiles")
    .select("full_name, email, phone, company_name")
    .eq("id", team.owner_user_id)
    .maybeSingle<{
      full_name: string | null;
      email: string | null;
      phone: string | null;
      company_name: string | null;
    }>();

  const before = {
    businessName: team.name,
    ownerName: profile?.full_name ?? "",
    ownerEmail: profile?.email ?? "",
    ownerPhone: profile?.phone ?? "",
  };

  if (edit.businessName !== undefined && edit.businessName !== team.name) {
    const { error } = await db
      .from("teams")
      .update({ name: edit.businessName })
      .eq("id", teamId);
    if (error) return { error: error.message };
    // The team name is mirrored from system_settings.companyName by a trigger
    // in the other direction, so the settings row is updated too — otherwise
    // the next settings save would silently revert the rename.
    await db
      .from("system_settings")
      .update({ company_name: edit.businessName })
      .eq("team_id", teamId);
  }

  const profilePatch: Record<string, string> = {};
  if (edit.ownerName !== undefined) profilePatch.full_name = edit.ownerName;
  if (edit.ownerEmail !== undefined) profilePatch.email = edit.ownerEmail;
  if (edit.ownerPhone !== undefined) profilePatch.phone = edit.ownerPhone;
  if (Object.keys(profilePatch).length > 0) {
    const { error } = await db
      .from("profiles")
      .update(profilePatch)
      .eq("id", team.owner_user_id);
    if (error) return { error: error.message };
  }

  if (edit.ownerEmail !== undefined && edit.ownerEmail !== before.ownerEmail) {
    const { error } = await db.auth.admin.updateUserById(team.owner_user_id, {
      email: edit.ownerEmail,
    });
    if (error) {
      return {
        error: `פרטי הפרופיל עודכנו, אך שינוי כתובת הכניסה נכשל: ${error.message}`,
      };
    }
  }

  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: "edit_customer",
    teamId,
    teamName: team.name,
    targetUserId: team.owner_user_id,
    targetUserEmail: before.ownerEmail,
    objectType: "workspace",
    objectId: teamId,
    before,
    after: { ...before, ...edit },
  });

  revalidatePath(`/admin/customers/${teamId}`);
  return {};
}

/** §26 — Extend Trial. */
export async function extendTrialAction(
  teamId: string,
  days: number,
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const db = adminDb();
  if (!Number.isFinite(days) || days <= 0 || days > 365) {
    return { error: "מספר ימים לא תקין" };
  }

  const { data: sub } = await db
    .from("billing_subscriptions")
    .select("team_id, trial_ends_at, expires_at, trial_active, access_level")
    .eq("team_id", teamId)
    .maybeSingle<{
      trial_ends_at: string | null;
      expires_at: string | null;
      trial_active: boolean | null;
      access_level: string | null;
    }>();
  if (!sub) return { error: "לא נמצא מנוי לחברה זו" };

  // Extend from whichever is later — the current trial end or now. Extending
  // from an already-expired date would hand out fewer days than asked for.
  const base = Math.max(
    Date.now(),
    sub.trial_ends_at ? Date.parse(sub.trial_ends_at) : 0,
  );
  const next = new Date(base + days * 86_400_000).toISOString();

  const { error } = await db
    .from("billing_subscriptions")
    .update({
      trial_ends_at: next,
      // Access is gated on `expires_at`, so extending only `trial_ends_at`
      // would move the label without giving the customer any more time.
      expires_at: next,
      trial_active: true,
      is_active: true,
      access_level: "trial",
      sync_source: "manual",
    })
    .eq("team_id", teamId);
  if (error) return { error: error.message };

  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: "extend_trial",
    teamId,
    teamName: await teamName(teamId),
    objectType: "subscription",
    objectId: teamId,
    before: { trialEndsAt: sub.trial_ends_at, expiresAt: sub.expires_at },
    after: { trialEndsAt: next, expiresAt: next },
    metadata: { days },
  });

  revalidatePath(`/admin/customers/${teamId}`);
  return {};
}

/** §26 — Change Plan. */
export async function changePlanAction(
  teamId: string,
  planId: string,
  amount: number | null,
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const db = adminDb();

  const { data: sub } = await db
    .from("billing_subscriptions")
    .select("plan_id, amount")
    .eq("team_id", teamId)
    .maybeSingle<{ plan_id: string | null; amount: number | null }>();
  if (!sub) return { error: "לא נמצא מנוי לחברה זו" };

  const patch: Record<string, unknown> = {
    plan_id: planId,
    sync_source: "manual",
  };
  if (amount !== null) patch.amount = amount;

  const { error } = await db
    .from("billing_subscriptions")
    .update(patch)
    .eq("team_id", teamId);
  if (error) return { error: error.message };

  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: "change_plan",
    teamId,
    teamName: await teamName(teamId),
    objectType: "subscription",
    objectId: teamId,
    // §34's "Plan: Basic → Pro" example, literally.
    before: { plan: sub.plan_id, amount: sub.amount },
    after: { plan: planId, amount: amount ?? sub.amount },
  });

  revalidatePath(`/admin/customers/${teamId}`);
  return {};
}

/** §26 — Cancel Subscription. */
export async function cancelSubscriptionAction(
  teamId: string,
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const db = adminDb();

  const { data: sub } = await db
    .from("billing_subscriptions")
    .select("plan_id, amount, cadence, will_renew, purchased_by_user_id")
    .eq("team_id", teamId)
    .maybeSingle<{
      plan_id: string | null;
      amount: number | null;
      cadence: string | null;
      will_renew: boolean | null;
      purchased_by_user_id: string | null;
    }>();
  if (!sub) return { error: "לא נמצא מנוי לחברה זו" };

  // `will_renew: false` stops the next charge; the cancellation timestamp is
  // stamped by the stamp_subscription_cancelled_at trigger. Access is
  // deliberately left running until `expires_at` — the customer paid for it.
  const { error } = await db
    .from("billing_subscriptions")
    .update({ will_renew: false, sync_source: "manual" })
    .eq("team_id", teamId);
  if (error) return { error: error.message };

  await trackEvent({
    type: "subscription_cancelled",
    userId: sub.purchased_by_user_id,
    teamId,
    plan: sub.plan_id ?? "",
    objectType: "subscription",
    metadata: { reason: "cancelled_by_super_admin", amount: sub.amount ?? 0 },
  });

  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: "cancel_subscription",
    teamId,
    teamName: await teamName(teamId),
    objectType: "subscription",
    objectId: teamId,
    before: { willRenew: sub.will_renew },
    after: { willRenew: false },
  });

  revalidatePath(`/admin/customers/${teamId}`);
  return {};
}

/** §26 — Disable / re-enable Workspace. */
export async function setWorkspaceStatusAction(
  teamId: string,
  status: "active" | "disabled",
  reason = "",
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const db = adminDb();

  const { data: team } = await db
    .from("teams")
    .select("name, status")
    .eq("id", teamId)
    .maybeSingle<{ name: string; status: string | null }>();
  if (!team) return { error: "החברה לא נמצאה" };

  const { error } = await db
    .from("teams")
    .update({
      status,
      disabled_at: status === "disabled" ? new Date().toISOString() : null,
      disabled_by: status === "disabled" ? ctx.userId : null,
      disabled_reason: status === "disabled" ? reason : "",
    })
    .eq("id", teamId);
  if (error) return { error: error.message };

  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: status === "disabled" ? "disable_workspace" : "enable_workspace",
    teamId,
    teamName: team.name,
    objectType: "workspace",
    objectId: teamId,
    before: { status: team.status ?? "active" },
    after: { status },
    metadata: reason ? { reason } : {},
  });

  revalidatePath(`/admin/customers/${teamId}`);
  return {};
}

/**
 * §26 — Change Owner.
 *
 * The new owner must already be a member of the workspace. Handing ownership to
 * an arbitrary user id would silently give a stranger full access to the
 * customer's CRM, which is not a support action.
 */
export async function changeOwnerAction(
  teamId: string,
  newOwnerUserId: string,
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const db = adminDb();

  const { data: team } = await db
    .from("teams")
    .select("name, owner_user_id")
    .eq("id", teamId)
    .maybeSingle<{ name: string; owner_user_id: string }>();
  if (!team) return { error: "החברה לא נמצאה" };

  const { data: membership } = await db
    .from("team_memberships")
    .select("user_id")
    .eq("team_id", teamId)
    .eq("user_id", newOwnerUserId)
    .maybeSingle<{ user_id: string }>();
  if (!membership) {
    return { error: "המשתמש שנבחר אינו חבר בחברה זו" };
  }

  const { error } = await db
    .from("teams")
    .update({ owner_user_id: newOwnerUserId })
    .eq("id", teamId);
  if (error) return { error: error.message };

  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: "change_owner",
    teamId,
    teamName: team.name,
    targetUserId: newOwnerUserId,
    objectType: "workspace",
    objectId: teamId,
    before: { ownerUserId: team.owner_user_id },
    after: { ownerUserId: newOwnerUserId },
  });

  revalidatePath(`/admin/customers/${teamId}`);
  return {};
}

/**
 * Test workspaces (migration 20261020120000_test_workspaces.sql) — keep the
 * team's own test accounts out of every console number, without deleting
 * anything. `null` hands the decision back to the automatic rule (internal
 * owner → test); `false` marks an internal-owned workspace as a real customer.
 */
export async function setTestWorkspaceAction(
  teamId: string,
  value: boolean | null,
): Promise<{ error?: string }> {
  const ctx = await requireSuperAdmin();
  const db = adminDb();

  const { data: team, error: readError } = await db
    .from("teams")
    .select("name, test_override")
    .eq("id", teamId)
    .maybeSingle<{ name: string; test_override: boolean | null }>();
  if (readError) {
    // The column only exists once the migration is pushed.
    return { error: "סימון חשבונות בדיקה עדיין לא הופעל במסד הנתונים." };
  }
  if (!team) return { error: "החברה לא נמצאה" };

  const { error } = await db
    .from("teams")
    .update({ test_override: value })
    .eq("id", teamId);
  if (error) return { error: error.message };

  await logAdminAction({
    adminUserId: ctx.userId,
    adminEmail: ctx.email,
    action: "set_test_workspace",
    teamId,
    teamName: team.name,
    objectType: "workspace",
    objectId: teamId,
    before: { test_override: team.test_override },
    after: { test_override: value },
  });

  revalidatePath(`/admin/customers/${teamId}`);
  revalidatePath("/admin/customers");
  revalidatePath("/admin");
  return {};
}
