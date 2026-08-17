import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * Client report (2026-08-17): "still cannot see the real numbers and contacts
 * from whatsapp" — every conversation in the inbox rendered as "שיחה ללא שם"
 * with a 14-digit non-number underneath it.
 *
 * Two independent causes, both from WhatsApp's LID addressing:
 *
 *   · the number — a `@lid` chat id carries no phone number, and the original
 *     `phoneFromChatId` took the digits off ANY suffix, so the LID itself was
 *     stored and displayed as the contact's phone.
 *   · the name — GOWS leaves `notifyName` unset on many events while still
 *     carrying the same value at `_data.Info.PushName`, so reading only the
 *     documented field found nothing.
 */

const resolveLidPhone = vi.fn();

vi.mock("@/lib/waha/client", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/waha/client")>(
      "@/lib/waha/client",
    );
  return {
    ...actual,
    resolveLidPhone: (...a: unknown[]) => resolveLidPhone(...a),
  };
});

/** Rows the fake table holds, and the updates applied to them. */
let rows: Record<string, unknown>[] = [];
const updates: Record<string, unknown>[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  tryCreateAdminClient: () => ({
    from() {
      const builder: Record<string, unknown> = {};
      for (const m of ["select", "eq", "like"]) builder[m] = () => builder;
      builder.update = (payload: Record<string, unknown>) => {
        updates.push(payload);
        return { eq: async () => ({ error: null }) };
      };
      builder.then = (r: (v: unknown) => void) => r({ data: rows, error: null });
      return builder;
    },
  }),
}));

const { pushNameFrom } = await import("@/lib/waha/messages");
const { repairChatIdentities } = await import("@/lib/waha/chat-identity");

beforeEach(() => {
  rows = [];
  updates.length = 0;
  resolveLidPhone.mockReset();
});

describe("pushNameFrom — why every chat was nameless", () => {
  it("uses notifyName when the engine sets it", () => {
    expect(pushNameFrom({ notifyName: "דנה" })).toBe("דנה");
  });

  it("falls back to _data.Info.PushName, which GOWS actually populates", () => {
    // The documented field is empty here; the name is one level down. Reading
    // only `notifyName` is what produced "שיחה ללא שם" on every row.
    expect(pushNameFrom({ _data: { Info: { PushName: "ימית ג׳רבי" } } })).toBe(
      "ימית ג׳רבי",
    );
  });

  it("prefers notifyName over the raw payload when both exist", () => {
    expect(
      pushNameFrom({ notifyName: "דנה", _data: { Info: { PushName: "אחר" } } }),
    ).toBe("דנה");
  });

  it("returns null rather than an empty string when there is no name", () => {
    // The caller spreads this conditionally; "" would overwrite a good name.
    expect(pushNameFrom({})).toBeNull();
    expect(pushNameFrom({ notifyName: "   " })).toBeNull();
    expect(pushNameFrom({ _data: { Info: {} } })).toBeNull();
  });

  it("survives a payload shaped nothing like it expects", () => {
    expect(pushNameFrom({ notifyName: 42, _data: "nope" })).toBeNull();
    expect(pushNameFrom({ _data: { Info: { PushName: 7 } } })).toBeNull();
  });
});

const chat = (over: Record<string, unknown> = {}) => ({
  id: "row-1",
  chat_id: "69570450690085@lid",
  phone: null,
  display_name: null,
  ...over,
});

const run = () =>
  repairChatIdentities({ session: "w-1", workspaceUserId: "user-1" });

describe("repairChatIdentities", () => {
  it("fills in the real number for a LID conversation", async () => {
    rows = [chat()];
    resolveLidPhone.mockResolvedValue("972533556337");

    const res = await run();

    expect(res).toMatchObject({ ok: true, scanned: 1, numbersResolved: 1 });
    expect(updates[0]).toMatchObject({ phone: "972533556337" });
  });

  it("replaces a phone that is really the LID", async () => {
    // The worst state: it looks like a number, so nobody notices it is fake.
    rows = [chat({ phone: "69570450690085" })];
    resolveLidPhone.mockResolvedValue("972533556337");

    const res = await run();

    expect(res.bogusCleared).toBe(1);
    expect(updates[0]).toMatchObject({ phone: "972533556337" });
  });

  it("clears a LID-as-phone even when no mapping exists", async () => {
    // "No number" is true; a fake one sends the user to call a number that
    // does not exist.
    rows = [chat({ phone: "69570450690085" })];
    resolveLidPhone.mockResolvedValue(null);

    const res = await run();

    expect(res.bogusCleared).toBe(1);
    expect(updates[0]).toMatchObject({ phone: null });
  });

  it("leaves a genuine phone number alone", async () => {
    rows = [chat({ phone: "972501234567" })];

    const res = await run();

    expect(res.numbersResolved).toBe(0);
    expect(updates).toHaveLength(0);
    expect(resolveLidPhone).not.toHaveBeenCalled();
  });

  it("writes nothing when there is no mapping and nothing is wrong", async () => {
    rows = [chat({ phone: null })];
    resolveLidPhone.mockResolvedValue(null);

    await run();

    expect(updates).toHaveLength(0);
  });

  it("is safe to re-run — a repaired row is skipped the second time", async () => {
    rows = [chat({ phone: "972533556337" })];

    const res = await run();

    expect(updates).toHaveLength(0);
    expect(res.numbersResolved).toBe(0);
  });
});
