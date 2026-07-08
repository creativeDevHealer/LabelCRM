import { createClient } from "@/lib/supabase/server";
import type { ChatTurn } from "@/lib/ai/assistant-types";
import { crmReadAllowed } from "@/lib/billing/dal-gate";

const MAX_TURNS = 80;

async function getUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims?.sub ?? null;
}

function trimHistory(turns: ChatTurn[]): ChatTurn[] {
  if (turns.length <= MAX_TURNS) return turns;
  return turns.slice(turns.length - MAX_TURNS);
}

/** Load persisted Label.AI conversation for the signed-in user. */
export async function loadAssistantChatHistory(): Promise<ChatTurn[]> {
  if (!(await crmReadAllowed())) return [];
  const userId = await getUserId();
  if (!userId) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("assistant_chat_sessions")
    .select("history")
    .eq("workspace_user_id", userId)
    .maybeSingle();
  if (error || !data?.history) return [];

  const raw = data.history;
  if (!Array.isArray(raw)) return [];
  return raw as ChatTurn[];
}

/** Persist the full conversation (trimmed to MAX_TURNS). */
export async function saveAssistantChatHistory(
  history: ChatTurn[],
): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  const supabase = await createClient();
  const trimmed = trimHistory(history);
  const { error } = await supabase.from("assistant_chat_sessions").upsert(
    {
      workspace_user_id: userId,
      history: trimmed,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "workspace_user_id" },
  );
  if (error) return { error: error.message };
  return {};
}

export async function clearAssistantChatHistory(): Promise<{ error?: string }> {
  const userId = await getUserId();
  if (!userId) return { error: "לא מחובר" };

  const supabase = await createClient();
  const { error } = await supabase
    .from("assistant_chat_sessions")
    .delete()
    .eq("workspace_user_id", userId);
  if (error) return { error: error.message };
  return {};
}
