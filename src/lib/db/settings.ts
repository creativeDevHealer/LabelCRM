import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import { getCurrentTeamId } from "@/lib/db/teams";
import {
  ACTIVITY_STATUS_LABEL,
  DEFAULT_NOTIFICATION_PREFS,
  EMPTY_SYSTEM_SETTINGS,
  type ActivityLogEntry,
  type ActivityLogStatus,
  type ApiKey,
  type ApiKeyWithSecret,
  type NotificationPreferences,
  type NotificationPreferencesInput,
  type SystemSettings,
  type SystemSettingsInput,
} from "@/lib/db/settings-types";

export type {
  ActivityLogEntry,
  ActivityLogStatus,
  ApiKey,
  ApiKeyWithSecret,
  NotificationPreferences,
  NotificationPreferencesInput,
  SystemSettings,
  SystemSettingsInput,
} from "@/lib/db/settings-types";

// Re-export the label map so consumers don't have to import from two places.
export { ACTIVITY_STATUS_LABEL };

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

/* ===========================================================================
 * General settings
 * ========================================================================= */

type SettingsRow = {
  workspace_user_id: string;
  team_id: string;
  logo_url: string;
  company_name: string;
  business_id: string;
  phone: string;
  email: string;
  city: string;
  address: string;
  postal_code: string;
  updated_at: string | null;
};

function rowToSettings(r: SettingsRow): SystemSettings {
  return {
    logoUrl: r.logo_url,
    companyName: r.company_name,
    businessId: r.business_id,
    phone: r.phone,
    email: r.email,
    city: r.city,
    address: r.address,
    postalCode: r.postal_code,
    updatedAt: r.updated_at,
  };
}

/** Business identity for the CURRENT team. `company_name` is the source of
 *  truth for the business name — a DB trigger mirrors it onto `teams.name`,
 *  which is what the header's team switcher renders. */
export async function getSystemSettings(): Promise<SystemSettings> {
  if (!(await crmReadAllowed())) return EMPTY_SYSTEM_SETTINGS;
  const teamId = await getCurrentTeamId();
  if (!teamId) return EMPTY_SYSTEM_SETTINGS;
  const supabase = await createClient();
  const { data } = await supabase
    .from("system_settings")
    .select("*")
    .eq("team_id", teamId)
    .maybeSingle();
  if (!data) return EMPTY_SYSTEM_SETTINGS;
  return rowToSettings(data as SettingsRow);
}

export async function upsertSystemSettings(
  patch: SystemSettingsInput,
): Promise<{ data?: SystemSettings; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const teamId = await getCurrentTeamId();
  if (!teamId) return { error: "לא נמצא צוות פעיל" };
  const supabase = await createClient();
  // Upsert keyed off `team_id` — singleton-per-team. Saving `company_name`
  // renames the team via the `sync_team_name_from_settings` trigger.
  const row: Record<string, unknown> = {
    workspace_user_id: userId,
    team_id: teamId,
  };
  if (patch.logoUrl !== undefined) row.logo_url = patch.logoUrl;
  if (patch.companyName !== undefined) row.company_name = patch.companyName.trim();
  if (patch.businessId !== undefined) row.business_id = patch.businessId.trim();
  if (patch.phone !== undefined) row.phone = patch.phone.trim();
  if (patch.email !== undefined) row.email = patch.email.trim();
  if (patch.city !== undefined) row.city = patch.city.trim();
  if (patch.address !== undefined) row.address = patch.address.trim();
  if (patch.postalCode !== undefined) row.postal_code = patch.postalCode.trim();

  const { data, error } = await supabase
    .from("system_settings")
    .upsert(row, { onConflict: "team_id" })
    .select("*")
    .single();
  if (error || !data) return { error: error?.message ?? "שמירה נכשלה" };
  return { data: rowToSettings(data as SettingsRow) };
}

/** Upload a logo image to the `avatars` bucket (reuses the existing
 *  public bucket — no need for a second bucket for one extra image type).
 *  Path: `<workspace>/logo-<hash>.<ext>`. Returns the public URL. */
export async function uploadCompanyLogo(
  file: File,
): Promise<{ url?: string; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();

  const dot = file.name.lastIndexOf(".");
  const ext =
    dot > 0
      ? file.name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "")
      : "png";
  const safeExt = ext.length > 0 && ext.length <= 5 ? ext : "png";

  const buffer = Buffer.from(await file.arrayBuffer());
  const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 16);
  const path = `${userId}/logo-${hash}.${safeExt}`;

  const { error } = await supabase.storage
    .from("avatars")
    .upload(path, buffer, {
      contentType: file.type || `image/${safeExt}`,
      upsert: true,
      cacheControl: "3600",
    });
  if (error) return { error: error.message };

  const { data } = supabase.storage.from("avatars").getPublicUrl(path);
  return { url: data.publicUrl };
}

/* ===========================================================================
 * Notification preferences
 * ========================================================================= */

type NotifRow = {
  workspace_user_id: string;
  email_tasks_enabled: boolean;
  email_assigned: boolean;
  email_due_reminder: boolean;
  email_daily_summary: boolean;
  inapp_enabled: boolean;
  inapp_assigned: boolean;
  inapp_due_reminder: boolean;
  inapp_daily_summary: boolean;
};

function rowToNotif(r: NotifRow): NotificationPreferences {
  return {
    emailTasksEnabled: r.email_tasks_enabled,
    emailAssigned: r.email_assigned,
    emailDueReminder: r.email_due_reminder,
    emailDailySummary: r.email_daily_summary,
    inappEnabled: r.inapp_enabled,
    inappAssigned: r.inapp_assigned,
    inappDueReminder: r.inapp_due_reminder,
    inappDailySummary: r.inapp_daily_summary,
  };
}

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  if (!(await crmReadAllowed())) return DEFAULT_NOTIFICATION_PREFS;
  const supabase = await createClient();
  const { data } = await supabase
    .from("notification_preferences")
    .select("*")
    .maybeSingle();
  if (!data) return DEFAULT_NOTIFICATION_PREFS;
  return rowToNotif(data as NotifRow);
}

export async function upsertNotificationPreferences(
  patch: NotificationPreferencesInput,
): Promise<{ data?: NotificationPreferences; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  const supabase = await createClient();

  // Translate camelCase keys → snake_case columns. Only listed keys make
  // it into the patch row so unspecified fields stay at their default.
  const map: Record<keyof NotificationPreferences, string> = {
    emailTasksEnabled: "email_tasks_enabled",
    emailAssigned: "email_assigned",
    emailDueReminder: "email_due_reminder",
    emailDailySummary: "email_daily_summary",
    inappEnabled: "inapp_enabled",
    inappAssigned: "inapp_assigned",
    inappDueReminder: "inapp_due_reminder",
    inappDailySummary: "inapp_daily_summary",
  };
  const row: Record<string, unknown> = { workspace_user_id: userId };
  for (const [k, v] of Object.entries(patch)) {
    const col = map[k as keyof NotificationPreferences];
    if (col) row[col] = v;
  }

  const { data, error } = await supabase
    .from("notification_preferences")
    .upsert(row, { onConflict: "workspace_user_id" })
    .select("*")
    .single();
  if (error || !data) return { error: error?.message ?? "שמירה נכשלה" };
  return { data: rowToNotif(data as NotifRow) };
}

/* ===========================================================================
 * API keys
 * ========================================================================= */

type ApiKeyRow = {
  id: string;
  name: string;
  key_hash: string;
  preview: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

function rowToApiKey(r: ApiKeyRow): ApiKey {
  return {
    id: r.id,
    name: r.name,
    preview: r.preview,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
    revokedAt: r.revoked_at,
  };
}

export async function listApiKeys(): Promise<ApiKey[]> {
  if (!(await crmReadAllowed())) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("api_keys")
    .select("*")
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return (data as ApiKeyRow[]).map(rowToApiKey);
}

/**
 * Create a new API key. Generates 32 random bytes → 64-char hex secret,
 * stores its SHA-256 hash, returns the plaintext exactly once.
 * Preview = first 16 chars + "******" so the settings UI can render a
 * recognisable suffix without exposing the secret.
 */
export async function createApiKey(
  name?: string,
): Promise<{ data?: ApiKeyWithSecret; error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };
  // The key targets the team selected at creation time — v1 API data
  // flows into that team rather than always the personal one.
  const teamId = await getCurrentTeamId();
  const supabase = await createClient();

  const secret = randomBytes(32).toString("hex");
  const hash = createHash("sha256").update(secret).digest("hex");
  const preview = `${secret.slice(0, 24)}******`;

  const { data, error } = await supabase
    .from("api_keys")
    .insert({
      workspace_user_id: userId,
      team_id: teamId,
      name: name?.trim() || "מפתח API אישי",
      key_hash: hash,
      preview,
    })
    .select("*")
    .single();
  if (error || !data) return { error: error?.message ?? "יצירה נכשלה" };
  return {
    data: { ...rowToApiKey(data as ApiKeyRow), secret },
  };
}

export async function revokeApiKey(id: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return { error: error.message };
  return {};
}

/* ===========================================================================
 * Activity log (read-only)
 * ========================================================================= */

type ActivityRow = {
  id: string;
  actor_email: string;
  actor_name: string;
  ip_address: string;
  device: string;
  browser: string;
  status: string;
  created_at: string;
};

function rowToActivity(r: ActivityRow): ActivityLogEntry {
  const status: ActivityLogStatus = (
    ["success", "failure", "unknown"] as const
  ).includes(r.status as never)
    ? (r.status as ActivityLogStatus)
    : "unknown";
  return {
    id: r.id,
    actorEmail: r.actor_email,
    actorName: r.actor_name,
    ipAddress: r.ip_address,
    device: r.device,
    browser: r.browser,
    status,
    createdAt: r.created_at,
  };
}

export async function listActivityLog(limit = 50): Promise<ActivityLogEntry[]> {
  if (!(await crmReadAllowed())) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("activity_log")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  return (data as ActivityRow[]).map(rowToActivity);
}
