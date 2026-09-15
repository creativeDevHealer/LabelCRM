"use server";

import { revalidatePath } from "next/cache";
import type {
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
} from "openai/resources/index";

import {
  getChatModel,
  getOpenAI,
  isOpenAiConfigured,
} from "@/lib/ai/openai-client";
import { buildSystemPrompt } from "@/lib/ai/system-prompt";
import { zonedDateIso } from "@/lib/ai/time-window";
import { CRM_TOOLS, executeToolCall } from "@/lib/ai/tools";
import type { AssistantChatResult, ChatTurn } from "@/lib/ai/assistant-types";
import {
  loadAssistantChatHistory,
  saveAssistantChatHistory,
  clearAssistantChatHistory,
} from "@/lib/db/assistant-chat";
import { getCurrentProfile } from "@/lib/db/profile";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import { consumeMonthlyQuota } from "@/lib/entitlements/server";
import { recordAiUsage } from "@/lib/analytics/ai-usage";

export type { AssistantChatResult, ChatTurn } from "@/lib/ai/assistant-types";

/* ===========================================================================
 * Main entry point. Implements the OpenAI tool-use loop:
 *
 *   1. Send the conversation (system + user history + assistant +
 *      tool replies so far) to the chat completions API with tools[].
 *   2. If the model returns plain text → done; return it.
 *   3. If the model returned tool_calls → execute each one server-side,
 *      append the results as tool messages, loop.
 *
 * Stops after MAX_ITERATIONS as a safety belt against runaway loops.
 * ========================================================================= */

const MAX_ITERATIONS = 6;

export async function assistantChatAction(
  history: ChatTurn[],
  userMessage: string,
): Promise<AssistantChatResult> {
  const gate = await billingGateError();
  if (gate) return { newTurns: [], error: gate };

  // §8.6 — AI is metered separately from everything else because it is the
  // one feature that spends tokens per use. Charged per TURN, before the
  // model is called: a turn can fan out into six tool-calling iterations, so
  // billing the response would let one quota unit buy an unbounded amount of
  // work. Even מתקדם passes through here — its "ללא הגבלה*" resolves to the
  // §6 fair-use ceiling rather than to no limit at all.
  const denied = await consumeMonthlyQuota("ai_monthly");
  if (denied) return { newTurns: [], error: denied.message };

  // §19 AI usage. Recorded on the request rather than the response so an
  // upstream OpenAI failure still counts as the customer having reached for
  // the feature — that is the signal §19 asks for.
  void recordAiUsage("assistant_chat");
  try {
    const openai = getOpenAI();
    const model = getChatModel();
    const profile = await getCurrentProfile();
    const firstName = profile?.full_name?.trim().split(/\s+/)[0] ?? "";
    // Spec 8 §4.3 — the Israel date. The model resolves "מחר" / "ביום ראשון"
    // from this, and a UTC server says "yesterday" until 02:00/03:00 local.
    const todayIso = zonedDateIso();

    // Build the API-shape message list from our slim turn history.
    const messages: ChatCompletionMessageParam[] = [
      { role: "system", content: buildSystemPrompt({ firstName, todayIso }) },
      ...turnsToApiMessages(history),
      { role: "user", content: userMessage },
    ];

    const newTurns: ChatTurn[] = [];
    // Track the user's turn first so the caller can append it directly.
    // (We pass `userMessage` instead so the client appends it at the
    // call site, but if we ever want to mirror it back we'd do so here.)

    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const completion = await openai.chat.completions.create({
        model,
        messages,
        tools: CRM_TOOLS,
        // Auto = let the model decide. We could force "required" to
        // ensure tool use, but auto matches the spec — sometimes the
        // model should just answer in text.
        tool_choice: "auto",
      });

      const choice = completion.choices[0];
      if (!choice) {
        return {
          newTurns,
          error: "המודל לא החזיר תשובה.",
        };
      }
      const msg = choice.message;

      // Case A — assistant returned tool_calls. Execute each, append
      // tool results, loop again.
      if (msg.tool_calls && msg.tool_calls.length > 0) {
        const toolCalls: ChatCompletionMessageToolCall[] = msg.tool_calls;
        newTurns.push({
          role: "assistant_tool_calls",
          toolCalls: toolCalls.map((tc) => ({
            id: tc.id,
            name: tc.type === "function" ? tc.function.name : tc.type,
            arguments:
              tc.type === "function" ? tc.function.arguments : "{}",
          })),
        });
        // Push the assistant message into the convo so the next
        // iteration includes it.
        messages.push({
          role: "assistant",
          content: msg.content ?? "",
          tool_calls: toolCalls,
        });

        // Execute tools in parallel. Each result becomes a tool
        // message the model sees on the next iteration.
        const results = await Promise.all(
          toolCalls.map(async (tc) => {
            if (tc.type !== "function") {
              return {
                tc,
                exec: {
                  result: { error: "unsupported tool call type" },
                  summary: "סוג קריאת כלי לא נתמך",
                  mutated: false,
                },
              };
            }
            const exec = await executeToolCall(
              tc.function.name,
              tc.function.arguments,
            );
            return { tc, exec };
          }),
        );
        for (const { tc, exec } of results) {
          const content = JSON.stringify(exec.result);
          newTurns.push({
            role: "tool",
            toolCallId: tc.id,
            toolName: tc.type === "function" ? tc.function.name : "",
            summary: exec.summary,
            content,
            mutated: exec.mutated,
          });
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content,
          });
        }
        // If any tool mutated state, revalidate so dashboard data
        // (KPIs, lists) refreshes on the next render.
        if (results.some(({ exec }) => exec.mutated)) {
          revalidatePath("/dashboard", "layout");
        }
        // Loop to get the assistant's follow-up text reply.
        continue;
      }

      // Case B — assistant returned final text. Done.
      const text = (msg.content ?? "").trim();
      newTurns.push({
        role: "assistant",
        content: text || "(תשובה ריקה — נסה שוב או נסח אחרת)",
      });
      return { newTurns };
    }

    // Hit the iteration cap — return what we have with a soft error.
    newTurns.push({
      role: "assistant",
      content:
        "נראה שנדרשו יותר מדי פעולות לשרשרת הזו. בוא נחלק לחלקים — מה החלק החשוב ביותר עכשיו?",
    });
    return { newTurns };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      newTurns: [
        {
          role: "assistant",
          content: `שגיאה בשירות AI: ${msg}`,
        },
      ],
      error: msg,
    };
  }
}

/* ===========================================================================
 * Spec 16.5 / 16.12 — server-side voice transcription via OpenAI Whisper.
 *
 * The browser records a short audio clip (webm/opus or mp4) and posts
 * it here as multipart form-data. We forward it to Whisper and return
 * the recognised Hebrew text, which the client drops into the composer
 * (never auto-sent — the user reviews before triggering CRM actions).
 *
 * This is the higher-quality, cross-browser path. The client falls
 * back to the browser Web Speech API when recording isn't available.
 * ========================================================================= */

export type TranscribeResult =
  | { ok: true; text: string }
  | { ok: false; error: string };

const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // OpenAI hard limit is 25 MB.

export async function transcribeAudioAction(
  formData: FormData,
): Promise<TranscribeResult> {
  const gate = await billingGateError();
  if (gate) return { ok: false, error: gate };
  if (!isOpenAiConfigured()) {
    return { ok: false, error: "שירות התמלול אינו מוגדר (חסר OPENAI_API_KEY)." };
  }
  const file = formData.get("audio");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "לא התקבל קובץ שמע." };
  }
  if (file.size > MAX_AUDIO_BYTES) {
    return { ok: false, error: "קובץ השמע גדול מדי (מקסימום 25MB)." };
  }

  // §8.6 — dictation is the assistant reached by voice, and Whisper bills us
  // per minute of audio. Charged after the size checks so a rejected file
  // never costs the user a unit of their allowance.
  const denied = await consumeMonthlyQuota("ai_monthly");
  if (denied) return { ok: false, error: denied.message };

  void recordAiUsage("assistant_transcribe");
  try {
    const openai = getOpenAI();
    const transcription = await openai.audio.transcriptions.create({
      file,
      model: "whisper-1",
      language: "he",
    });
    const text = transcription.text?.trim() ?? "";
    if (!text) return { ok: false, error: "לא זוהה דיבור בהקלטה." };
    return { ok: true, text };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `תמלול נכשל: ${msg}` };
  }
}

export async function loadAssistantHistoryAction(): Promise<ChatTurn[]> {
  const gate = await billingReadGateError();
  if (gate) return [];
  return loadAssistantChatHistory();
}

export async function saveAssistantHistoryAction(
  history: ChatTurn[],
): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  return saveAssistantChatHistory(history);
}

export async function clearAssistantHistoryAction(): Promise<{ error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  return clearAssistantChatHistory();
}

/* ===========================================================================
 * Convert our slim turn history → OpenAI message-array shape.
 * ========================================================================= */

function turnsToApiMessages(
  turns: ChatTurn[],
): ChatCompletionMessageParam[] {
  const out: ChatCompletionMessageParam[] = [];
  for (const t of turns) {
    if (t.role === "user") {
      out.push({ role: "user", content: t.content });
    } else if (t.role === "assistant") {
      out.push({ role: "assistant", content: t.content });
    } else if (t.role === "assistant_tool_calls") {
      out.push({
        role: "assistant",
        content: "",
        tool_calls: t.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: { name: tc.name, arguments: tc.arguments },
        })),
      });
    } else if (t.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: t.toolCallId,
        content: t.content,
      });
    }
  }
  return out;
}
