/**
 * §19 — AI usage tracking, simplified for V1.
 *
 * "Do not build a complex AI analytics system yet." So this records one
 * `ai_used` event per AI request with the action name in metadata — enough for
 * the four numbers §19 asks for (workspaces, users, requests, requests per
 * user) plus the optional "top AI action types", and nothing more. No prompt
 * capture, no token accounting.
 *
 * A separate module from `events.ts` only because it resolves the acting user
 * and team from the session, which `events.ts` deliberately does not do (it is
 * also called from webhooks and cron, where there is no session).
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import { trackEvent } from "@/lib/analytics/events";

/** Which part of the product asked the model to do something. */
export type AiAction =
  | "assistant_chat"
  | "assistant_transcribe"
  | "dashboard_insights";

export async function recordAiUsage(action: AiAction): Promise<void> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    const userId = data?.claims?.sub;
    if (!userId) return;
    await trackEvent({
      type: "ai_used",
      userId,
      teamId: await getCurrentTeamId(),
      objectType: "ai_request",
      metadata: { action },
    });
  } catch {
    // Best-effort — an analytics failure must never break an AI request.
  }
}
