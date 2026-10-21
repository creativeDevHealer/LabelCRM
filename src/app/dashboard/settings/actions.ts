"use server";

import { revalidatePath } from "next/cache";
import {
  createApiKey,
  revokeApiKey,
  upsertNotificationPreferences,
  upsertSystemSettings,
  uploadCompanyLogo,
  type ApiKeyWithSecret,
  type NotificationPreferences,
  type NotificationPreferencesInput,
  type SystemSettings,
  type SystemSettingsInput,
} from "@/lib/db/settings";
import { billingGateError } from "@/lib/billing/access";
import {
  FIX_FIELDS_MESSAGE,
  validateGeneralSettings,
  type GeneralFieldErrors,
} from "@/lib/settings-validation";

const touch = () => revalidatePath("/dashboard/settings");

/* ----------------- General settings ----------------- */

export async function updateSystemSettingsAction(
  patch: SystemSettingsInput,
): Promise<{
  data?: SystemSettings;
  error?: string;
  /** Per-field messages (e.g. `{ email: "כתובת מייל לא תקינה" }`) when the
   *  payload was rejected for validation — the form puts them on the fields. */
  fieldErrors?: GeneralFieldErrors;
}> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  // Server-side validation is the authority: the DB has no format checks,
  // so without this anything the client let through was stored as-is.
  const fieldErrors = validateGeneralSettings(patch);
  if (Object.keys(fieldErrors).length > 0) {
    return { error: FIX_FIELDS_MESSAGE, fieldErrors };
  }
  try {
    const res = await upsertSystemSettings(patch);
    if (!res.error) touch();
    return res;
  } catch (e) {
    console.error("[settings] updateSystemSettings failed", e);
    return { error: "שמירת השינויים נכשלה. נסו שוב." };
  }
}

export async function uploadLogoAction(
  formData: FormData,
): Promise<{ url?: string; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "קובץ חסר" };
  if (file.size === 0) return { error: "קובץ ריק" };
  if (file.size > 4 * 1024 * 1024) return { error: "קובץ גדול מדי (מקס׳ 4MB)" };
  if (!file.type.startsWith("image/")) return { error: "סוג קובץ לא נתמך" };
  return await uploadCompanyLogo(file);
}

/* ----------------- Notifications -------------------- */

export async function updateNotificationsAction(
  patch: NotificationPreferencesInput,
): Promise<{ data?: NotificationPreferences; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await upsertNotificationPreferences(patch);
  if (!res.error) touch();
  return res;
}

/* ----------------- API keys ------------------------- */

export async function createApiKeyAction(
  name?: string,
): Promise<{ data?: ApiKeyWithSecret; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createApiKey(name);
  if (!res.error) touch();
  return res;
}

export async function revokeApiKeyAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await revokeApiKey(id);
  if (!res.error) touch();
  return res;
}
