/**
 * Lee brief §8 — AI field-mapping analysis for landing-page lead webhooks.
 *
 * Session-free and pure: takes a captured sample payload and the team's
 * existing custom-field definitions, returns a proposed source→target
 * mapping. Shared by the authenticated review action
 * (webhook-actions.ts) AND the public ingestion endpoint
 * (api/webhooks/lead/[token]) so analysis can run automatically the
 * moment the first lead arrives — not only when the user opens the review.
 *
 * Server-only (uses the OpenAI client, which reads server env).
 */

import { getChatModel, getOpenAI, isOpenAiConfigured } from "@/lib/ai/openai-client";

export type MappingProposal = {
  fields: Array<{
    source: string;
    /** fullName | firstName | lastName | phone | email | company |
     *  custom:<slug> | ignore */
    target: string;
    /** The sample value, for display in the review table. */
    sample: string;
    /** For custom targets — a suggested Hebrew label for the field. */
    customLabel?: string;
  }>;
};

/** Flatten one nesting level ("fields": {...}) so simple wrapped payloads
 *  still expose their keys. Mirrors the ingestion endpoint's flatten. */
export function flattenSample(
  payload: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v == null) continue;
    if (typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) {
        if (v2 == null || typeof v2 === "object") continue;
        out[`${k}.${k2}`] = String(v2);
      }
    } else if (!Array.isArray(v)) {
      out[k] = String(v);
    }
  }
  return out;
}

/** Propose a field mapping for a captured sample. Falls back to a
 *  language-aware heuristic when OpenAI is unconfigured or errors, so the
 *  flow never blocks. */
export async function proposeMappingFromSample(
  samplePayload: Record<string, unknown>,
  existingCustomFields: Array<{ id: string; label: string }> = [],
): Promise<MappingProposal> {
  const flat = flattenSample(samplePayload);
  const keys = Object.entries(flat).slice(0, 40);
  if (keys.length === 0) return { fields: [] };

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

  if (!isOpenAiConfigured()) return heuristic();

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
            `Existing custom fields (target "custom:<id>"): ${JSON.stringify(existingCustomFields)}. ` +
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
      fields: keys.map(([source, sample]) => {
        const ai = bySource.get(source);
        return {
          source,
          target: ai?.target ?? "ignore",
          sample,
          customLabel: ai?.customLabel,
        };
      }),
    };
  } catch {
    return heuristic();
  }
}
