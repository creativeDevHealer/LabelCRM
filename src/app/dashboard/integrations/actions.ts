"use server";

import { revalidatePath } from "next/cache";
import {
  disconnectUserIntegration,
  upsertUserIntegration,
  type IntegrationState,
  type UserIntegration,
} from "@/lib/db/integrations";
import { INTEGRATIONS_CATALOG } from "@/lib/db/integrations-catalog";
import { billingGateError } from "@/lib/billing/access";

const touch = () => revalidatePath("/dashboard/integrations");

/**
 * Connect (or reconfigure) an integration. The caller passes the
 * `integration_id` from the static catalog plus provider-specific
 * config. The server validates that the integration exists and isn't
 * marked `comingSoon` before persisting.
 */
export async function connectIntegrationAction(
  integrationId: string,
  config: Record<string, unknown>,
  state: IntegrationState = "connected",
): Promise<{ data?: UserIntegration; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const entry = INTEGRATIONS_CATALOG.find((c) => c.id === integrationId);
  if (!entry) return { error: "אינטגרציה לא קיימת" };
  if (entry.comingSoon) return { error: "אינטגרציה זו עדיין לא זמינה" };

  const res = await upsertUserIntegration({
    integrationId,
    state,
    config,
  });
  if (!res.error) touch();
  return res;
}

export async function disconnectIntegrationAction(
  integrationId: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await disconnectUserIntegration(integrationId);
  if (!res.error) touch();
  return res;
}
