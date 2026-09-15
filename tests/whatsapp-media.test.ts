import { describe, it, expect } from "vitest";

/**
 * Spec 8 §13.2 — "in a demo, voice recordings were NOT visible".
 *
 * Nothing in the bubble was missing. What reached it was wrong, at every hop:
 *
 *   · the TYPE — GOWS sends a voice note with no top-level `type`, so it was
 *     stored as `chat` with an empty body and rendered as "[chat]";
 *   · the URL — WAHA writes its own base URL (localhost) into `media.url`, and
 *     the proxy refused anything not on the app's WAHA_BASE_URL;
 *   · the FILE — WAHA deletes it after 180 seconds.
 *
 * These lock down the pure pieces of the fix. The webhook → storage → proxy
 * path needs a live WAHA and bucket; see docs/waha-setup.md "Verify on live".
 */

import {
  deriveMessageType,
  describeMessageType,
  extensionForMimetype,
  isInlineSafe,
  isMissingMediaColumnError,
  mediaFilenameFrom,
  mediaKindOf,
  mediaMimetypeFrom,
  mediaPatch,
  messagePreviewText,
  parseByteRange,
  resolveContentType,
  upgradeMessageType,
  VOICE_NOTE_MIMETYPE,
} from "@/lib/whatsapp/media";
import {
  normaliseWahaMessage,
  rebaseWahaFileUrl,
  webhookNeedsUpdate,
  WEBHOOK_EVENTS,
} from "@/lib/waha/client";
import { pickEchoCandidate } from "@/lib/waha/messages";

/** A GOWS voice note as the webhook delivers it — note: no `type`. */
const gowsVoice = {
  id: "false_972501234567@c.us_3EB0C767D26A1D2C0C2E",
  from: "972501234567@c.us",
  to: "972509999999@c.us",
  fromMe: false,
  body: "",
  hasMedia: true,
  media: {
    url: "http://localhost:3000/api/files/w-1/3EB0C767D26A1D2C0C2E.oga",
    mimetype: "audio/ogg; codecs=opus",
    filename: null,
  },
  _data: {
    Info: { MediaType: "ptt", Type: "media", PushName: "דנה" },
    Message: {
      audioMessage: {
        URL: "https://mmg.whatsapp.net/v/t62.7117-24/abc",
        mimetype: "audio/ogg; codecs=opus",
        PTT: true,
        seconds: 2,
      },
    },
  },
};

describe("deriveMessageType — what a message IS", () => {
  it("reads a GOWS voice note as ptt, though it carries no `type`", () => {
    // The demo failure: `payload.type ?? "chat"` stored this as text.
    expect(deriveMessageType(gowsVoice)).toBe("ptt");
  });

  it("finds a voice note from the raw protobuf alone", () => {
    expect(
      deriveMessageType({
        _data: { Message: { audioMessage: { PTT: true } } },
      }),
    ).toBe("ptt");
    // NOWEB spells the flag with the proto name.
    expect(
      deriveMessageType({ _data: { message: { audioMessage: { ptt: true } } } }),
    ).toBe("ptt");
  });

  it("tells an audio file from a voice note", () => {
    expect(
      deriveMessageType({ _data: { Message: { audioMessage: { PTT: false } } } }),
    ).toBe("audio");
  });

  it("looks inside disappearing-message wrappers", () => {
    expect(
      deriveMessageType({
        _data: {
          Message: {
            ephemeralMessage: { message: { audioMessage: { PTT: true } } },
          },
        },
      }),
    ).toBe("ptt");
  });

  it("trusts an explicit engine type other than chat", () => {
    expect(deriveMessageType({ type: "ptt" })).toBe("ptt");
    expect(deriveMessageType({ type: "voice" })).toBe("ptt");
    expect(deriveMessageType({ type: "image" })).toBe("image");
  });

  it("does not let an explicit `chat` hide a media payload", () => {
    expect(deriveMessageType({ ...gowsVoice, type: "chat" })).toBe("ptt");
  });

  it("falls back to the mimetype, then to a generic attachment", () => {
    expect(deriveMessageType({ media: { mimetype: "audio/mpeg" } })).toBe("audio");
    expect(deriveMessageType({ media: { mimetype: "image/jpeg" } })).toBe("image");
    expect(deriveMessageType({ media: { mimetype: "application/pdf" } })).toBe(
      "document",
    );
    expect(deriveMessageType({ hasMedia: true })).toBe("document");
  });

  it("keeps a link preview as text — `url` is not a file", () => {
    expect(
      deriveMessageType({ _data: { Info: { MediaType: "url" } } }),
    ).toBe("chat");
  });

  it("is chat when nothing suggests an attachment", () => {
    expect(deriveMessageType({ type: "chat" })).toBe("chat");
    expect(deriveMessageType({})).toBe("chat");
  });
});

describe("mimetype and filename", () => {
  it("prefers WAHA's media block, then the protobuf", () => {
    expect(mediaMimetypeFrom(gowsVoice)).toBe("audio/ogg; codecs=opus");
    expect(
      mediaMimetypeFrom({
        _data: { Message: { imageMessage: { mimetype: "image/webp" } } },
      }),
    ).toBe("image/webp");
  });

  it("assumes WhatsApp's OGG/Opus for a voice note that names none", () => {
    expect(mediaMimetypeFrom({ type: "ptt" })).toBe(VOICE_NOTE_MIMETYPE);
    expect(mediaMimetypeFrom({ type: "chat" })).toBeNull();
  });

  it("reads a document's filename", () => {
    expect(mediaFilenameFrom({ media: { filename: "חוזה.pdf" } })).toBe("חוזה.pdf");
    expect(
      mediaFilenameFrom({
        _data: { Message: { documentMessage: { fileName: "quote.pdf" } } },
      }),
    ).toBe("quote.pdf");
  });
});

describe("mediaKindOf — which player", () => {
  it("gives a voice note the voice player", () => {
    expect(mediaKindOf("ptt", null)).toBe("voice");
    expect(mediaKindOf("voice", null)).toBe("voice");
  });

  it("plays an audio file that arrived as a document", () => {
    // What our own voice note becomes when sendVoice falls back to sendFile.
    expect(mediaKindOf("document", "audio/webm")).toBe("audio");
    expect(mediaKindOf("document", "application/pdf")).toBe("document");
  });

  it("uses the mimetype when the type says nothing", () => {
    expect(mediaKindOf("chat", "image/png")).toBe("image");
    expect(mediaKindOf("chat", null)).toBeNull();
  });
});

describe("previews", () => {
  it("names a voice note instead of leaving the chat list blank", () => {
    expect(messagePreviewText("ptt", null)).toBe("🎤 הודעה קולית");
    expect(messagePreviewText("ptt", "")).toBe("🎤 הודעה קולית");
  });

  it("prefixes a caption with its attachment's icon", () => {
    expect(messagePreviewText("image", "הנה החוזה")).toBe("📷 הנה החוזה");
  });

  it("leaves text alone, and an empty text empty", () => {
    expect(messagePreviewText("chat", "שלום")).toBe("שלום");
    expect(messagePreviewText("chat", "")).toBeNull();
  });

  it("describes a bodiless non-media message in words, not `[type]`", () => {
    expect(describeMessageType("location")).toBe("📍 מיקום");
    expect(describeMessageType("e2e_notification")).toBe("הודעה שאינה נתמכת");
  });
});

describe("merging a late payload onto an existing row", () => {
  it("upgrades chat to a real type, and audio to ptt — never downgrades", () => {
    expect(upgradeMessageType("chat", "ptt")).toBe("ptt");
    expect(upgradeMessageType("audio", "ptt")).toBe("ptt");
    expect(upgradeMessageType("ptt", "audio")).toBeNull();
    expect(upgradeMessageType("image", "chat")).toBeNull();
  });

  it("fills only what is missing", () => {
    expect(
      mediaPatch(
        {
          message_type: "chat",
          media_url: null,
          media_mimetype: null,
          media_filename: "kept.pdf",
        },
        {
          messageType: "ptt",
          mediaUrl: "http://w/api/files/a.oga",
          mimetype: "audio/ogg",
          filename: "other.pdf",
        },
      ),
    ).toEqual({
      message_type: "ptt",
      media_url: "http://w/api/files/a.oga",
      media_mimetype: "audio/ogg",
    });
  });

  it("does not write columns a pre-migration row does not have", () => {
    const patch = mediaPatch(
      { message_type: "chat", media_url: null },
      { messageType: "ptt", mediaUrl: null, mimetype: "audio/ogg", filename: null },
    );
    expect(patch).toEqual({ message_type: "ptt" });
  });

  it("recognises the missing-column error, and only that", () => {
    expect(
      isMissingMediaColumnError({
        code: "PGRST204",
        message:
          "Could not find the 'media_mimetype' column of 'whatsapp_messages' in the schema cache",
      }),
    ).toBe(true);
    expect(
      isMissingMediaColumnError({
        code: "42703",
        message: "column whatsapp_messages.media_path does not exist",
      }),
    ).toBe(true);
    expect(
      isMissingMediaColumnError({ code: "23505", message: "duplicate key" }),
    ).toBe(false);
    expect(isMissingMediaColumnError(null)).toBe(false);
  });
});

describe("serving", () => {
  it("answers with a playable type when WAHA or storage say octet-stream", () => {
    expect(
      resolveContentType("application/octet-stream", "audio/ogg; codecs=opus", "ptt"),
    ).toBe("audio/ogg");
    expect(resolveContentType(null, null, "ptt")).toBe("audio/ogg");
    expect(resolveContentType("image/png", "image/jpeg", "image")).toBe("image/png");
  });

  it("renders audio inline — it used to be forced to download", () => {
    expect(isInlineSafe("audio/ogg")).toBe(true);
    expect(isInlineSafe("video/mp4")).toBe(true);
    expect(isInlineSafe("image/svg+xml")).toBe(false);
    expect(isInlineSafe("text/html")).toBe(false);
  });

  it("parses the byte ranges Safari needs before it will play anything", () => {
    expect(parseByteRange(null, 100)).toBeNull();
    expect(parseByteRange("bytes=0-1", 100)).toEqual({ start: 0, end: 1 });
    expect(parseByteRange("bytes=10-", 100)).toEqual({ start: 10, end: 99 });
    expect(parseByteRange("bytes=0-500", 100)).toEqual({ start: 0, end: 99 });
    expect(parseByteRange("bytes=-20", 100)).toEqual({ start: 80, end: 99 });
    expect(parseByteRange("bytes=200-", 100)).toBe("unsatisfiable");
    // Multi-range: serve the whole file rather than a multipart body.
    expect(parseByteRange("bytes=0-1,5-6", 100)).toBeNull();
  });

  it("names stored objects by type", () => {
    expect(extensionForMimetype("audio/ogg; codecs=opus")).toBe("ogg");
    expect(extensionForMimetype("image/jpeg")).toBe("jpg");
    expect(extensionForMimetype(null)).toBe("bin");
  });
});

describe("rebaseWahaFileUrl — the proxy's SSRF guard", () => {
  const base = "https://waha.uselabel.io";

  it("accepts WAHA's own localhost URL and points it at the real server", () => {
    // Every inbound attachment used to be refused here.
    expect(
      rebaseWahaFileUrl("http://localhost:3000/api/files/w-1/3EB0.oga", base),
    ).toBe("https://waha.uselabel.io/api/files/w-1/3EB0.oga");
  });

  it("accepts a relative file path", () => {
    expect(rebaseWahaFileUrl("/api/files/a.jpg", base)).toBe(
      "https://waha.uselabel.io/api/files/a.jpg",
    );
  });

  it("keeps a base URL's own path prefix", () => {
    expect(
      rebaseWahaFileUrl("http://localhost:3000/api/files/a.jpg", "https://x.io/waha"),
    ).toBe("https://x.io/waha/api/files/a.jpg");
  });

  it("never leaves /api/files/, and never goes anywhere but the base host", () => {
    expect(rebaseWahaFileUrl("http://evil.example/api/sessions", base)).toBeNull();
    expect(rebaseWahaFileUrl("http://localhost:3000/api/files/../sessions", base)).toBeNull();
    expect(
      rebaseWahaFileUrl("http://localhost:3000/api/files/..%2F..%2Fapi%2Fsessions", base),
    ).toBeNull();
    expect(rebaseWahaFileUrl("file:///etc/passwd", base)).toBeNull();
    expect(rebaseWahaFileUrl("http://localhost:3000/api/files/a.jpg", "")).toBeNull();
    // The host of a forged URL is discarded, not followed.
    expect(rebaseWahaFileUrl("http://169.254.169.254/api/files/x", base)).toBe(
      "https://waha.uselabel.io/api/files/x",
    );
  });
});

describe("session webhook config", () => {
  const url = "https://www.uselabel.io/api/webhooks/waha";

  it("subscribes to message.any, so voice notes sent from the phone arrive", () => {
    expect(WEBHOOK_EVENTS).toContain("message.any");
    expect(WEBHOOK_EVENTS).not.toContain("message");
  });

  it("flags a session still on the old event list", () => {
    expect(
      webhookNeedsUpdate(
        [{ url, events: ["message", "session.status", "message.ack"] }],
        url,
      ),
    ).toBe(true);
    expect(webhookNeedsUpdate(null, url)).toBe(true);
    expect(webhookNeedsUpdate([{ url: "https://old.example", events: WEBHOOK_EVENTS }], url)).toBe(
      true,
    );
  });

  it("leaves a current session alone — every update restarts it", () => {
    expect(
      webhookNeedsUpdate([{ url, events: [...WEBHOOK_EVENTS], hmac: null }], url),
    ).toBe(false);
  });
});

describe("history normalisation", () => {
  it("keeps a voice note's type and media fields", () => {
    const m = normaliseWahaMessage({ ...gowsVoice, body: null, media: null });
    expect(m.type).toBe("ptt");
    expect(m.hasMedia).toBe(true);
    expect(m.mediaMimetype).toBe("audio/ogg; codecs=opus");
    expect(m.mediaUrl).toBeNull();
  });
});

describe("pickEchoCandidate — our send meeting its echo", () => {
  const row = (external_id: string, body: string | null, message_type = "chat") => ({
    id: `row-${external_id}`,
    external_id,
    body,
    message_type,
  });

  it("does nothing when the exact id is already stored", () => {
    expect(
      pickEchoCandidate([row("true_1@c.us_3EB0AAAA1111", "hi")], {
        externalId: "true_1@c.us_3EB0AAAA1111",
        body: "hi",
        messageType: "chat",
      }),
    ).toBeNull();
  });

  it("matches an id WAHA returned in a different shape", () => {
    const r = row("3EB0AAAA1111", "hi");
    expect(
      pickEchoCandidate([r], {
        externalId: "true_972501234567@c.us_3EB0AAAA1111",
        body: "hi",
        messageType: "chat",
      }),
    ).toBe(r);
  });

  it("adopts the oldest local placeholder with the same text", () => {
    const first = row("local-w-1-1", "same");
    const second = row("local-w-1-2", "same");
    expect(
      pickEchoCandidate([first, second], {
        externalId: "true_1@c.us_3EB0BBBB2222",
        body: "same",
        messageType: "chat",
      }),
    ).toBe(first);
  });

  it("pairs a media echo with a media placeholder, not with text", () => {
    const text = row("local-w-1-1", null);
    const voice = row("local-w-1-2", null, "audio");
    expect(
      pickEchoCandidate([text, voice], {
        externalId: "true_1@c.us_3EB0CCCC3333",
        body: null,
        messageType: "ptt",
      }),
    ).toBe(voice);
  });

  it("adopts nothing that does not fit", () => {
    expect(
      pickEchoCandidate([row("local-w-1-1", "other")], {
        externalId: "true_1@c.us_3EB0DDDD4444",
        body: "hi",
        messageType: "chat",
      }),
    ).toBeNull();
  });
});
