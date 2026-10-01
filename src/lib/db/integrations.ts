import { createClient } from "@/lib/supabase/server";
import { crmReadAllowed } from "@/lib/billing/dal-gate";
import {
  type IntegrationState,
  type UserIntegration,
} from "@/lib/db/integrations-catalog";

export type { IntegrationState, UserIntegration } from "@/lib/db/integrations-catalog";

type Row = {
  integration_id: string;
  state: string;
  config: Record<string, unknown> | null;
  connected_at: string | null;
};

function rowTo(r: Row): UserIntegration {
  const state: IntegrationState =
    r.state === "connected" || r.state === "waiting"
      ? r.state
      : "disconnected";
  return {
    integrationId: r.integration_id,
    state,
    config: r.config ?? {},
    connectedAt: r.connected_at,
  };
}

export async function listUserIntegrations(): Promise<UserIntegration[]> {
  if (!(await crmReadAllowed())) return [];
  return readOwnIntegrations();
}

/**
 * The caller's own connection rows WITHOUT the billing read gate — for the
 * connect flows only (connect panels, the onboarding integrations step), never
 * for CRM data.
 *
 * /onboarding/integrations runs BEFORE /onboarding/plan starts the trial, so a
 * new user has no subscription there. Through the gated list above every
 * connect flow read its own freshly-written row back as "not connected" — for
 * WhatsApp that meant Connect created the session but never showed the QR.
 *
 * Safe ungated: RLS returns only the caller's own rows, the matching write
 * (`upsertUserIntegration`) was never gated, and a lapsed subscriber is
 * paywalled out of the dashboard at the layout.
 */
export async function listOwnIntegrationsForConnect(): Promise<UserIntegration[]> {
  return readOwnIntegrations();
}

async function readOwnIntegrations(): Promise<UserIntegration[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("user_integrations")
    .select("integration_id, state, config, connected_at");
  if (error || !data) return [];
  return (data as Row[]).map(rowTo);
}

export async function upsertUserIntegration(input: {
  integrationId: string;
  state: IntegrationState;
  config?: Record<string, unknown>;
}): Promise<{ data?: UserIntegration; error?: string }> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "לא מחובר" };

  const row = {
    workspace_user_id: userId,
    integration_id: input.integrationId,
    state: input.state,
    config: input.config ?? {},
    connected_at:
      input.state === "connected" ? new Date().toISOString() : null,
  };

  const { data, error } = await supabase
    .from("user_integrations")
    .upsert(row, { onConflict: "workspace_user_id,integration_id" })
    .select("integration_id, state, config, connected_at")
    .single();
  if (error || !data) return { error: error?.message ?? "שמירה נכשלה" };
  return { data: rowTo(data as Row) };
}

export async function disconnectUserIntegration(
  integrationId: string,
): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { error } = await supabase
    .from("user_integrations")
    .delete()
    .eq("integration_id", integrationId);
  if (error) return { error: error.message };
  return {};
}
