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
import { getChatModel, getOpenAI, isOpenAiConfigured } from "@/lib/ai/openai-client";
import { resolveSiteUrl } from "@/lib/tranzila/config";

export type { LeadWebhook, WebhookFieldMapping } from "@/lib/db/lead-webhooks";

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
 * ------------------------------------------------------------------------- */

export type MappingProposal = {
  fields: Array<{
    source: string;
    /** Proposed target (fullName/firstName/lastName/phone/email/company/
     *  custom:<slug>/ignore). */
    target: string;
    /** The sample value, for display. */
    sample: string;
    /** For custom targets — a suggested Hebrew label for the new field. */
    customLabel?: string;
  }>;
};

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

  // Flatten one nesting level, mirroring the ingestion endpoint.
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(hook.samplePayload)) {
    if (v == null) continue;
    if (typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) {
        if (v2 == null || typeof v2 === "object") continue;
        flat[`${k}.${k2}`] = String(v2);
      }
    } else if (!Array.isArray(v)) {
      flat[k] = String(v);
    }
  }
  const keys = Object.entries(flat).slice(0, 40);
  if (keys.length === 0) return { error: "המטען שהתקבל ריק" };

  // Heuristic fallback when OpenAI isn't configured.
  const heuristic = (): MappingProposal => ({
    fields: keys.map(([source, sample]) => {
      const k = source.toLowerCase();
      let target = "ignore";
      if (/full.?name|^name$|שם מלא/.test(k)) target = "fullName";
      else if (/first|פרטי/.test(k)) target = "firstName";
      else if (/last|surname|משפחה/.test(k)) target = "lastName";
      else if (/phone|tel|mobile|טלפון|נייד/.test(k)) target = "phone";
      else if (/mail|אימייל|מייל/.test(k)) target = "email";
      else if (/company|business|חברה|עסק/.test(k)) target = "company";
      return { source, target, sample };
    }),
  });

  if (!isOpenAiConfigured()) return { proposal: heuristic() };

  try {
    const openai = getOpenAI();
    const completion = await openai.chat.completions.create({
      model: getChatModel(),
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            `You map landing-page form payloads to CRM contact fields. ` +
            `Built-in targets: fullName, firstName, lastName, phone, email, company. ` +
            `Existing custom fields (target "custom:<id>"): ${JSON.stringify(input.existingCustomFields)}. ` +
            `For meaningful unknown fields propose target "custom:<new-ascii-slug>" plus a short Hebrew customLabel. ` +
            `For technical/tracking keys (ids, timestamps, tokens, page urls) use "ignore". ` +
            `Reply JSON: {"fields":[{"source":string,"target":string,"customLabel":string?}]} — one entry per input key, source EXACTLY as given.`,
        },
        {
          role: "user",
          content: JSON.stringify(Object.fromEntries(keys)),
        },
      ],
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const parsed = JSON.parse(raw) as {
      fields?: Array<{ source?: string; target?: string; customLabel?: string }>;
    };
    const bySource = new Map(
      (parsed.fields ?? [])
        .filter((f) => f.source && f.target)
        .map((f) => [f.source as string, f]),
    );
    return {
      proposal: {
        fields: keys.map(([source, sample]) => {
          const ai = bySource.get(source);
          return {
            source,
            target: ai?.target ?? "ignore",
            sample,
            customLabel: ai?.customLabel,
          };
        }),
      },
    };
  } catch {
    // Model hiccup → fall back to the heuristic so the flow never blocks.
    return { proposal: heuristic() };
  }
}
