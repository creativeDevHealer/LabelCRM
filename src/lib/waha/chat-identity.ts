/**
 * Repairing the identity of conversations already in the inbox.
 *
 * WHY THIS EXISTS
 * Client report (2026-08-17): "still cannot see the real numbers and contacts
 * from whatsapp". Every conversation rendered as "שיחה ללא שם" with a 14-digit
 * non-number underneath.
 *
 * The cause is WhatsApp's LID addressing. A conversation can arrive as
 * `69570450690085@lid` rather than `972533556337@c.us`; the LID is an opaque
 * per-account identifier, so the id carries neither a phone number nor a name.
 * Rows written before this was handled fall into two states, both visible in
 * production:
 *
 *   · `phone` NULL           — nothing was stored, so the UI had no title.
 *   · `phone` = the LID      — worse, because it *looks* like a number. These
 *                              came from the original `phoneFromChatId`, which
 *                              took the digits from any suffix.
 *
 * Fixing the ingest paths only helps conversations that receive a new message.
 * This walks what is already stored and repairs it in place.
 *
 * Safe to re-run: it only ever replaces a wrong or missing value with a
 * resolved one, and skips rows that are already correct.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import { resolveLidPhone } from "@/lib/waha/client";

type ChatRow = {
  id: string;
  chat_id: string;
  phone: string | null;
  display_name: string | null;
};

export type IdentityRepairResult = {
  ok: boolean;
  /** LID conversations examined. */
  scanned: number;
  /** Rows given a real phone number. */
  numbersResolved: number;
  /** Rows whose `phone` held a LID and has now been corrected or cleared. */
  bogusCleared: number;
  reason?: string;
};

/** The digits of a chat id, ignoring its suffix. */
function idDigits(chatId: string): string {
  return chatId.split("@")[0]?.replace(/\D/g, "") ?? "";
}

export async function repairChatIdentities(opts: {
  session: string;
  workspaceUserId: string;
}): Promise<IdentityRepairResult> {
  const admin = tryCreateAdminClient();
  if (!admin) {
    return {
      ok: false,
      scanned: 0,
      numbersResolved: 0,
      bogusCleared: 0,
      reason: "no-service-role",
    };
  }

  const { data, error } = await admin
    .from("whatsapp_chats")
    .select("id, chat_id, phone, display_name")
    .eq("workspace_user_id", opts.workspaceUserId)
    .like("chat_id", "%@lid");

  if (error) {
    return {
      ok: false,
      scanned: 0,
      numbersResolved: 0,
      bogusCleared: 0,
      reason: error.message,
    };
  }

  const rows = (data ?? []) as ChatRow[];
  let numbersResolved = 0;
  let bogusCleared = 0;

  for (const row of rows) {
    const lidDigits = idDigits(row.chat_id);
    // A `phone` equal to the chat id's own digits is the LID masquerading as a
    // number — the exact thing the client was looking at.
    const phoneIsLid = Boolean(row.phone) && row.phone === lidDigits;
    const needsPhone = !row.phone || phoneIsLid;
    if (!needsPhone) continue;

    const resolved = await resolveLidPhone(opts.session, row.chat_id);

    // Nothing to write when there is no mapping AND nothing wrong is stored.
    if (!resolved && !phoneIsLid) continue;

    const { error: upErr } = await admin
      .from("whatsapp_chats")
      .update({
        // Clearing beats leaving a LID in place: "no number" is true, and a
        // fake one sends the user off to call a number that does not exist.
        phone: resolved,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id);

    if (upErr) {
      console.error("[waha-identity] update failed", row.chat_id, upErr.message);
      continue;
    }
    if (resolved) numbersResolved++;
    if (phoneIsLid) bogusCleared++;
  }

  return { ok: true, scanned: rows.length, numbersResolved, bogusCleared };
}

/** Exported for the repair script and tests. */
export const __test = { idDigits };
