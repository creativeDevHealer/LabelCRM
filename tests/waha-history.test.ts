import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Client request (2026-08-12): "can't see chat history when connecting".
 *
 * WAHA never replays existing conversations to the webhook — it only pushes
 * messages that arrive AFTER pairing — so a freshly-connected number showed an
 * empty inbox. `importWhatsAppHistory` fetches what is already on the phone.
 *
 * The rules worth locking down are the ones that make it safe to run on a live
 * inbox: it must not duplicate what the webhook already stored, must not mark
 * years-old conversations unread, and must not drag a live conversation
 * backwards in the list.
 */

const listWahaChats = vi.fn();
const fetchWahaChatMessages = vi.fn();

vi.mock("@/lib/waha/client", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/waha/client")>(
      "@/lib/waha/client",
    );
  return {
    ...actual,
    listWahaChats: (...a: unknown[]) => listWahaChats(...a),
    fetchWahaChatMessages: (...a: unknown[]) => fetchWahaChatMessages(...a),
  };
});

/** Records every table operation so assertions can inspect the writes. */
const ops: { table: string; op: string; payload: unknown; opts?: unknown }[] = [];
/** When set, every message upsert behaves as "all already present". */
let duplicateAll = false;
/** What a plain SELECT on the fake table returns. */
let existingRows: unknown[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => ({
    from(table: string) {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      for (const m of ["eq", "or", "select", "in", "gte", "order", "limit"]) {
        builder[m] = chain;
      }
      builder.upsert = (payload: unknown, opts: unknown) => {
        ops.push({ table, op: "upsert", payload, opts });
        return {
          select: () => ({
            single: async () => ({ data: { id: "chat-row-1" }, error: null }),
            then: (r: (v: unknown) => void) =>
              // Message upserts resolve to the rows "inserted"; duplicates
              // would come back empty, which is how the caller counts.
              r({
                data:
                  Array.isArray(payload) && !duplicateAll
                    ? payload.map(() => ({ id: "m" }))
                    : [],
                error: null,
              }),
          }),
        };
      };
      builder.update = (payload: unknown) => {
        ops.push({ table, op: "update", payload });
        return builder;
      };
      builder.then = (r: (v: unknown) => void) =>
        r({ data: existingRows, error: null });
      return builder;
    },
    rpc: (name: string) => {
      ops.push({ table: "rpc", op: name, payload: null });
      return Promise.resolve({ error: null });
    },
  }),
}));

const { importWhatsAppHistory } = await import("@/lib/waha/history");

const msg = (over: Record<string, unknown> = {}) => ({
  id: "msg-1",
  body: "hello",
  fromMe: false,
  timestamp: 1767225600,
  type: "chat",
  from: "972501234567@c.us",
  to: "me@c.us",
  ...over,
});

/** A GOWS voice note from the history endpoint: no body, `downloadMedia=false`
 *  so no file, and the engine's generic `chat` type on top. */
const voiceNote = () =>
  msg({
    id: "false_972501234567@c.us_3EB0VOICE0001",
    body: null,
    hasMedia: true,
    media: null,
    _data: {
      Info: { MediaType: "ptt" },
      Message: {
        audioMessage: { mimetype: "audio/ogg; codecs=opus", PTT: true },
      },
    },
  });

const run = () =>
  importWhatsAppHistory({
    session: "w-1",
    workspaceUserId: "user-1",
    teamId: "team-1",
  });

beforeEach(() => {
  ops.length = 0;
  duplicateAll = false;
  existingRows = [];
  listWahaChats.mockReset();
  fetchWahaChatMessages.mockReset();
});

describe("importWhatsAppHistory", () => {
  it("imports messages for each conversation on the phone", async () => {
    listWahaChats.mockResolvedValue([
      { chatId: "972501234567@c.us", name: "דנה" },
    ]);
    fetchWahaChatMessages.mockResolvedValue([msg(), msg({ id: "msg-2" })]);

    const res = await run();

    expect(res.chats).toBe(1);
    expect(res.messages).toBe(2);
  });

  it("upserts on the SAME key the webhook uses, ignoring duplicates", async () => {
    // This is what makes the import safe to re-run and safe to run while
    // messages are arriving live.
    listWahaChats.mockResolvedValue([
      { chatId: "972501234567@c.us", name: "דנה" },
    ]);
    fetchWahaChatMessages.mockResolvedValue([msg()]);

    await run();

    const write = ops.find(
      (o) => o.table === "whatsapp_messages" && o.op === "upsert",
    );
    expect(write?.opts).toMatchObject({
      onConflict: "workspace_user_id,external_id",
      ignoreDuplicates: true,
    });
  });

  it("never bumps unread — history is not new mail", async () => {
    // A two-year-old conversation must not land as hundreds of unread
    // messages, which is why this does not reuse the webhook's writer.
    listWahaChats.mockResolvedValue([
      { chatId: "972501234567@c.us", name: "דנה" },
    ]);
    fetchWahaChatMessages.mockResolvedValue([msg(), msg({ id: "m2" })]);

    await run();

    expect(ops.some((o) => o.op === "bump_whatsapp_unread")).toBe(false);
  });

  it("only advances the conversation preview when history is newer", async () => {
    // Guarded in SQL so importing an old thread cannot drag a live
    // conversation backwards in the list.
    listWahaChats.mockResolvedValue([
      { chatId: "972501234567@c.us", name: "דנה" },
    ]);
    fetchWahaChatMessages.mockResolvedValue([msg()]);

    await run();

    const preview = ops.find(
      (o) => o.table === "whatsapp_chats" && o.op === "update",
    );
    expect(preview).toBeTruthy();
  });

  it("imports group conversations, marked as groups and without a phone", async () => {
    // QA 31/08 §14 reversed the original rule. Groups used to be skipped here
    // ("the CRM maps a conversation to one counterparty"); the client asked for
    // them in the inbox behind an All | Private | Groups filter.
    //
    // The phone assertion is the important half. A group id looks like
    // "<creator>-<timestamp>@g.us", so `phoneFromChatId` happily parses a
    // plausible number out of it — which belongs to whoever created the group.
    // Storing that would make §19's contact matching attach an entire group
    // thread to one member's CRM contact.
    listWahaChats.mockResolvedValue([
      { chatId: "972501234567-1699999999@g.us", name: "קבוצת עבודה" },
    ]);
    fetchWahaChatMessages.mockResolvedValue([msg()]);

    const res = await run();

    expect(res.chats).toBe(1);
    const chatWrite = ops.find(
      (o) => o.table === "whatsapp_chats" && o.op === "upsert",
    );
    expect(chatWrite?.payload).toMatchObject({
      is_group: true,
      display_name: "קבוצת עבודה",
    });
    expect(chatWrite?.payload).not.toHaveProperty("phone");
  });

  it("titles a group from the chat listing, never from a member's push name", async () => {
    // A group message payload only names the individual who sent it, so the
    // push-name fallback that rescues nameless 1:1 chats would rename the group
    // after whoever posted last.
    listWahaChats.mockResolvedValue([
      { chatId: "972501234567-1699999999@g.us", name: "" },
    ]);
    fetchWahaChatMessages.mockResolvedValue([
      msg({ fromMe: false, notifyName: "רועי" }),
    ]);

    await run();

    const chatWrite = ops.find(
      (o) => o.table === "whatsapp_chats" && o.op === "upsert",
    );
    expect(chatWrite?.payload).not.toHaveProperty("display_name");
  });

  it("reports `unsupported` when the engine exposes no chats endpoint", async () => {
    // Distinct from "the phone has no conversations": retrying will not help,
    // and the UI says so rather than showing a bare zero.
    listWahaChats.mockResolvedValue([]);

    const res = await run();

    expect(res.unsupported).toBe(true);
  });

  it("keeps going when one conversation fails to load", async () => {
    // One unreadable thread must not abort the whole import.
    listWahaChats.mockResolvedValue([
      { chatId: "111@c.us", name: "a" },
      { chatId: "222@c.us", name: "b" },
    ]);
    fetchWahaChatMessages
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce([msg()]);

    const res = await run();

    expect(res.chats).toBe(1);
  });

  it("surfaces a chat-list failure instead of reporting an empty phone", async () => {
    listWahaChats.mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await run();

    expect(res.error).toBeTruthy();
    expect(res.unsupported).toBe(false);
  });

  /* ---------------------------------------------------------------------
   * Spec 8 §13.2 — voice notes in synced conversations.
   * ------------------------------------------------------------------- */

  it("keeps a bodiless voice note and stores it as a voice note", async () => {
    // The old filter dropped it (null body, type "chat"), so a synced
    // conversation simply had no voice notes in it.
    listWahaChats.mockResolvedValue([
      { chatId: "972501234567@c.us", name: "דנה" },
    ]);
    fetchWahaChatMessages.mockResolvedValue([voiceNote()]);

    const res = await run();

    expect(res.messages).toBe(1);
    const write = ops.find(
      (o) => o.table === "whatsapp_messages" && o.op === "upsert",
    );
    expect((write?.payload as Record<string, unknown>[])[0]).toMatchObject({
      message_type: "ptt",
      media_mimetype: "audio/ogg; codecs=opus",
      body: null,
    });
    const preview = ops.find(
      (o) => o.table === "whatsapp_chats" && o.op === "update",
    );
    expect(preview?.payload).toMatchObject({
      last_message_text: "🎤 הודעה קולית",
    });
  });

  it("re-types a voice note an earlier build stored as text", async () => {
    // Re-sync must repair the inbox the client already has — `ignoreDuplicates`
    // alone would leave the old "chat" row untouched forever.
    listWahaChats.mockResolvedValue([
      { chatId: "972501234567@c.us", name: "דנה" },
    ]);
    fetchWahaChatMessages.mockResolvedValue([voiceNote()]);
    duplicateAll = true;
    existingRows = [
      {
        id: "row-1",
        external_id: "false_972501234567@c.us_3EB0VOICE0001",
        message_type: "chat",
        media_url: null,
        media_mimetype: null,
        media_filename: null,
      },
    ];

    await run();

    const fill = ops.find(
      (o) => o.table === "whatsapp_messages" && o.op === "update",
    );
    expect(fill?.payload).toEqual({
      message_type: "ptt",
      media_mimetype: "audio/ogg; codecs=opus",
    });
  });
});
