import OpenAI from "openai";

/**
 * Spec 16 — singleton OpenAI client.
 *
 * Server-only — never import from client components. The API key is
 * `OPENAI_API_KEY` (server-side env var, NOT NEXT_PUBLIC_*).
 *
 * We cache the client at module level so every server-action call
 * reuses the same underlying HTTP keep-alive connection pool.
 */

let cached: OpenAI | null = null;

/**
 * True when a server-side OpenAI key is present. Callers that can
 * degrade gracefully (dashboard insights, voice transcription) check
 * this instead of catching the throw from `getOpenAI()`.
 */
export function isOpenAiConfigured(): boolean {
  return !!process.env.OPENAI_API_KEY?.trim();
}

export function getOpenAI(): OpenAI {
  if (cached) return cached;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Missing OPENAI_API_KEY env var. Add it to .env.local and restart the server. See .env.example for details.",
    );
  }
  cached = new OpenAI({ apiKey });
  return cached;
}

/** Resolve the chat model from env, falling back to gpt-4o-mini for
 *  the best price/perf balance on tool-using chats. */
export function getChatModel(): string {
  return process.env.OPENAI_CHAT_MODEL?.trim() || "gpt-4o-mini";
}
