import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "node:crypto";

import {
  phoneToChatId,
  sessionNameFor,
  workspaceIdFromSession,
} from "@/lib/waha/client";
import { resolveWhatsAppSender } from "@/lib/whatsapp/provider";
import { phoneFromChatId } from "@/lib/waha/messages";

describe("waha session naming", () => {
  it("derives a session name from the workspace id and round-trips it", () => {
    const id = "3f0c1a92-5d6e-4c11-9a77-1b2c3d4e5f60";
    const session = sessionNameFor(id);
    expect(session).toBe(`w-${id}`);
    expect(workspaceIdFromSession(session)).toBe(id);
  });

  it("refuses to route a session it did not name", () => {
    // A foreign/hand-made session must not resolve to a workspace — this is
    // what stops an attacker-controlled session name reaching a tenant.
    expect(workspaceIdFromSession("default")).toBeNull();
    expect(workspaceIdFromSession("other-prefix-123")).toBeNull();
    expect(workspaceIdFromSession("w-")).toBeNull();
  });
});

describe("phoneToChatId", () => {
  it("converts a local Israeli number to an international chatId", () => {
    expect(phoneToChatId("050-123-4567")).toBe("972501234567@c.us");
  });

  it("passes an already-international number through", () => {
    expect(phoneToChatId("972501234567")).toBe("972501234567@c.us");
  });

  it("rejects junk", () => {
    expect(phoneToChatId("")).toBeNull();
    expect(phoneToChatId("abc")).toBeNull();
    expect(phoneToChatId("12345")).toBeNull();
  });

  it("keeps the leading zero rule stable — this decides who a broadcast reaches", () => {
    // Locked deliberately: a change here silently redirects every Israeli
    // number in a campaign.
    expect(phoneToChatId("0501234567")).toBe("972501234567@c.us");
    expect(phoneToChatId("05-01-234-567")).toBe("972501234567@c.us");
  });
});

describe("webhook HMAC verification", () => {
  // Mirrors the check in the route: SHA-512 over the raw body.
  const sign = (body: string, key: string) =>
    crypto.createHmac("sha512", key).update(body, "utf8").digest("hex");

  it("produces a stable signature for the same body and key", () => {
    const body = JSON.stringify({ event: "session.status", session: "w-1" });
    expect(sign(body, "secret")).toBe(sign(body, "secret"));
  });

  it("changes when the body or the key changes", () => {
    const a = sign('{"a":1}', "secret");
    expect(sign('{"a":2}', "secret")).not.toBe(a);
    expect(sign('{"a":1}', "other")).not.toBe(a);
  });
});

describe("resolveWhatsAppSender", () => {
  const OLD = { ...process.env };

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => {
    process.env = { ...OLD };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports a clear reason when nothing is connected", async () => {
    delete process.env.WAHA_BASE_URL;
    delete process.env.WAHA_API_KEY;
    const res = await resolveWhatsAppSender(async () => null);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("אינו מוגדר");
  });

  it("refuses to send when WAHA is not configured on the server", async () => {
    delete process.env.WAHA_BASE_URL;
    delete process.env.WAHA_API_KEY;
    const res = await resolveWhatsAppSender(async () => null);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("אינו מוגדר בשרת");
  });

  it("prefers WAHA when the workspace has a session", async () => {
    process.env.WAHA_BASE_URL = "https://waha.example";
    process.env.WAHA_API_KEY = "k";
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ name: "w-1", status: "WORKING" }),
    } as unknown as Response);

    const res = await resolveWhatsAppSender(async (id) =>
      id === "whatsapp-waha" ? ({ session: "w-1" } as never) : null,
    );
    expect(res.ok).toBe(true);
  });

  it("degrades gracefully when the WAHA server is unreachable", async () => {
    // A dead/misconfigured WAHA host must not throw: the broadcast worker
    // iterates tenants without a per-row catch, so one bad row would kill the
    // whole run. Expect a clean failure result instead.
    process.env.WAHA_BASE_URL = "https://waha.invalid";
    process.env.WAHA_API_KEY = "k";
    vi.mocked(fetch).mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await resolveWhatsAppSender(async (id) =>
      id === "whatsapp-waha" ? ({ session: "w-1" } as never) : null,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("אינו זמין");
  });

  it("refuses to send when the WAHA session is not WORKING", async () => {
    process.env.WAHA_BASE_URL = "https://waha.example";
    process.env.WAHA_API_KEY = "k";
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ name: "w-1", status: "SCAN_QR_CODE" }),
    } as unknown as Response);

    const res = await resolveWhatsAppSender(async (id) =>
      id === "whatsapp-waha" ? ({ session: "w-1" } as never) : null,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("scan_qr_code");
  });

  /* ---------------------------------------------------------------------
   * Addressing. A reply passes the conversation's OWN chat id; a broadcast
   * passes a phone number. Rebuilding `<digits>@c.us` from a LID is what
   * returned "no LID found for …@s.whatsapp.net" and surfaced as a 500.
   * ------------------------------------------------------------------- */

  /** Connect a WORKING session, then capture what /api/sendText was posted. */
  async function sendVia(target: string): Promise<Record<string, unknown>> {
    process.env.WAHA_BASE_URL = "https://waha.example";
    process.env.WAHA_API_KEY = "k";
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ name: "w-1", status: "WORKING" }),
    } as unknown as Response);

    const sender = await resolveWhatsAppSender(async (id) =>
      id === "whatsapp-waha" ? ({ session: "w-1" } as never) : null,
    );
    if (!sender.ok) throw new Error("expected a working sender");
    await sender.send(target, "hi");

    const call = vi
      .mocked(fetch)
      .mock.calls.find((c) => String(c[0]).includes("/api/sendText"));
    if (!call) throw new Error("sendText was never called");
    return JSON.parse(String((call[1] as RequestInit).body)) as Record<
      string,
      unknown
    >;
  }

  it("sends a LID conversation to its own @lid address, untouched", async () => {
    // The exact failure the client hit: this used to go out as
    // "69570450690085@c.us" and WhatsApp answered "no LID found".
    const body = await sendVia("69570450690085@lid");
    expect(body.chatId).toBe("69570450690085@lid");
  });

  it("passes a normal @c.us chat id through unchanged", async () => {
    const body = await sendVia("972501234567@c.us");
    expect(body.chatId).toBe("972501234567@c.us");
  });

  it("still converts a bare phone number for broadcasts", async () => {
    // Broadcasts start from a contact's phone, not from a conversation.
    const body = await sendVia("0501234567");
    expect(body.chatId).toBe("972501234567@c.us");
  });
});

describe("inbound message normalisation", () => {
  // `phoneFromChatId` is imported from the real module rather than copied:
  // this block used to hold its own duplicate, which stayed happily green
  // while production mis-read a LID as a phone number.

  const toIso = (timestamp?: number): string => {
    if (!timestamp) return new Date(0).toISOString();
    const ms = timestamp > 1e12 ? timestamp : timestamp * 1000;
    return new Date(ms).toISOString();
  };

  it("extracts the phone number from a chat id", () => {
    expect(phoneFromChatId("972501234567@c.us")).toBe("972501234567");
  });

  it("returns null for a group chat id", () => {
    expect(phoneFromChatId("1234-5678@g.us")).toBeNull();
  });

  it("does NOT treat a linked id (@lid) as a phone number", () => {
    // WhatsApp addresses some conversations by an opaque "linked id" rather
    // than a phone. Reading its digits as a number is what displayed
    // "69570450690085" as the contact's phone, and what made the reply path
    // build `…@c.us` and get "no LID found …" back with a 500.
    expect(phoneFromChatId("69570450690085@lid")).toBeNull();
  });

  it("accepts the s.whatsapp.net form of a phone id", () => {
    expect(phoneFromChatId("972501234567@s.whatsapp.net")).toBe("972501234567");
  });

  it("returns null for a bare id with no domain", () => {
    expect(phoneFromChatId("972501234567")).toBeNull();
  });

  it("treats WAHA's seconds timestamp as seconds, not milliseconds", () => {
    // 1767225600 = 2026-01-01T00:00:00Z. Reading it as ms would land in 1970.
    expect(toIso(1767225600)).toBe("2026-01-01T00:00:00.000Z");
  });

  it("still handles a millisecond timestamp if the provider switches", () => {
    expect(toIso(1767225600000)).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("webhook authentication fails closed", () => {
  const body = JSON.stringify({
    event: "message",
    session: "w-3f0c1a92-5d6e-4c11-9a77-1b2c3d4e5f60",
    payload: {},
  });

  const post = async (headers: Record<string, string> = {}) => {
    const { POST } = await import("@/app/api/webhooks/waha/route");
    return POST(
      new Request("https://x.io/api/webhooks/waha", {
        method: "POST",
        body,
        headers,
      }),
    );
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("rejects every event in production when no secret is configured", async () => {
    // The endpoint is public. A dropped env var must not silently turn off
    // authentication and let anyone write into any workspace.
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("WAHA_WEBHOOK_SECRET", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post();
    expect(res.status).toBe(401);
  });

  it("still allows unsigned events outside production, so local dev works", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("WAHA_WEBHOOK_SECRET", "");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await post();
    expect(res.status).toBe(200);
  });

  it("rejects a wrong signature when a secret IS configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("WAHA_WEBHOOK_SECRET", "s3cret");
    const res = await post({ "x-webhook-hmac": "deadbeef" });
    expect(res.status).toBe(401);
  });

  it("accepts a correctly signed event", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("WAHA_WEBHOOK_SECRET", "s3cret");
    const sig = crypto
      .createHmac("sha512", "s3cret")
      .update(body, "utf8")
      .digest("hex");
    const res = await post({ "x-webhook-hmac": sig });
    expect(res.status).toBe(200);
  });
});
