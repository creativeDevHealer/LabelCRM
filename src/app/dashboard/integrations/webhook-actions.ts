"use server";

/**
 * Lee brief §8 — lead-webhook management + AI field-mapping analysis.
 */

import { revalidatePath } from "next/cache";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import {
  createLeadWebhook,
  deleteLeadWebhook,
  listLeadWebhooks,
  updateLeadWebhook,
  type LeadWebhook,
  type WebhookFieldMapping,
} from "@/lib/db/lead-webhooks";
import {
  proposeMappingFromSample,
  type MappingProposal,
} from "@/lib/leads/analyze-mapping";
import { resolveSiteUrl } from "@/lib/tranzila/config";

export type { LeadWebhook, WebhookFieldMapping } from "@/lib/db/lead-webhooks";
export type { MappingProposal } from "@/lib/leads/analyze-mapping";

export async function listLeadWebhooksAction(): Promise<{
  webhooks: LeadWebhook[];
  /** Base URL to prefix `/api/webhooks/lead/<token>` for copy-paste. */
  siteUrl: string;
}> {
  const gate = await billingReadGateError();
  if (gate) return { webhooks: [], siteUrl: resolveSiteUrl() };
  return { webhooks: await listLeadWebhooks(), siteUrl: resolveSiteUrl() };
}

export async function createLeadWebhookAction(
  name: string,
): Promise<{ data?: LeadWebhook; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await createLeadWebhook(name);
  if (!res.error) revalidatePath("/dashboard/integrations");
  return res;
}

export async function renameLeadWebhookAction(
  id: string,
  name: string,
): Promise<{ data?: LeadWebhook; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  return updateLeadWebhook(id, { name });
}

export async function deleteLeadWebhookAction(
  id: string,
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const res = await deleteLeadWebhook(id);
  if (!res.error) revalidatePath("/dashboard/integrations");
  return res;
}

/** Reset to awaiting_sample so the next test lead refreshes the sample —
 *  re-analysis without minting a new webhook/URL (per the brief). */
export async function resetLeadWebhookForReanalysisAction(
  id: string,
): Promise<{ data?: LeadWebhook; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  return updateLeadWebhook(id, { status: "awaiting_sample" });
}

export async function setLeadWebhookPausedAction(
  id: string,
  paused: boolean,
): Promise<{ data?: LeadWebhook; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  return updateLeadWebhook(id, { status: paused ? "paused" : "active" });
}

/** Approve a mapping → webhook goes live. */
export async function approveLeadWebhookMappingAction(
  id: string,
  mapping: WebhookFieldMapping,
): Promise<{ data?: LeadWebhook; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const clean: WebhookFieldMapping = {
    fields: mapping.fields
      .filter((f) => f.source.trim() && f.target.trim())
      .map((f) => ({ source: f.source.trim(), target: f.target.trim() })),
  };
  if (!clean.fields.some((f) => f.target !== "ignore")) {
    return { error: "יש למפות לפחות שדה אחד" };
  }
  const res = await updateLeadWebhook(id, {
    fieldMapping: clean,
    status: "active",
  });
  if (!res.error) revalidatePath("/dashboard/integrations");
  return res;
}

/* ---------------------------------------------------------------------------
 * AI analysis — propose a mapping from the captured sample payload.
 * The intake route pre-computes this on arrival (analysis is stored on the
 * webhook); this action is the on-demand fallback used by the review dialog
 * when no stored proposal exists yet.
 * ------------------------------------------------------------------------- */

export async function analyzeLeadWebhookSampleAction(input: {
  webhookId: string;
  /** Existing custom-field defs so the AI can map into them:
   *  [{ id, label }] */
  existingCustomFields: Array<{ id: string; label: string }>;
}): Promise<{ proposal?: MappingProposal; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };

  const { webhooks } = await listLeadWebhooksAction();
  const hook = webhooks.find((w) => w.id === input.webhookId);
  if (!hook) return { error: "Webhook לא נמצא" };
  if (!hook.samplePayload) {
    return { error: "עדיין לא התקבל ליד לדוגמה — שלח ליד בדיקה מדף הנחיתה" };
  }

  const proposal = await proposeMappingFromSample(
    hook.samplePayload,
    input.existingCustomFields,
  );
  if (proposal.fields.length === 0) return { error: "המטען שהתקבל ריק" };
  return { proposal };
}
