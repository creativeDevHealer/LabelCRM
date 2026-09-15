/**
 * WhatsApp media vocabulary — Spec 8 §13.2 (voice messages).
 *
 * WHY THIS EXISTS
 * In the client demo, voice notes did not show up in the inbox at all. The
 * rendering code was there; what it received was wrong. The GOWS engine sends a
 * `message` payload with NO top-level `type` for a voice note, so the webhook
 * stored every one of them as `chat` with an empty body. The bubble then had
 * nothing to play and printed a literal "[chat]".
 *
 * What a message IS has to be read from several places, in order of
 * reliability:
 *
 *   1. `payload.type`, when the engine sets it to something other than "chat"
 *      (WEBJS / NOWEB do: "ptt", "image", …);
 *   2. `_data.type`, the same field one level down on WEBJS;
 *   3. `_data.Info.MediaType` — GOWS: "ptt", "image", "document", …;
 *   4. `_data.Message.<kind>Message` — the raw WhatsApp protobuf; a voice note
 *      is an `audioMessage` with `PTT: true`;
 *   5. `media.mimetype` — `audio/*` means audio even when nothing else says so;
 *   6. `hasMedia: true` with no other clue — an attachment of unknown kind,
 *      which is still better rendered as a file than as text.
 *
 * Pure and client-safe: the bubble and the chat list use the same vocabulary
 * the webhook writes.
 */

/** Stored `message_type` values that carry an attachment. */
const MEDIA_TYPES = new Set([
  "image",
  "video",
  "audio",
  "ptt",
  "voice",
  "document",
  "sticker",
]);

export function isMediaType(type: string | null | undefined): boolean {
  return MEDIA_TYPES.has((type ?? "").toLowerCase());
}

/** How the bubble renders an attachment. */
export type MediaKind = "image" | "video" | "voice" | "audio" | "document";

function kindFromMimetype(mimetype: string | null | undefined): MediaKind | null {
  const mt = (mimetype ?? "").toLowerCase().trim();
  if (!mt) return null;
  if (mt.startsWith("audio/")) return "audio";
  if (mt.startsWith("image/")) return "image";
  if (mt.startsWith("video/")) return "video";
  return "document";
}

/**
 * Pick the player for a stored message.
 *
 * A `document` whose mimetype is audio still gets a player: that is what a
 * voice note becomes when `/api/sendVoice` rejects the browser's recording and
 * we fall back to `/api/sendFile` (see `sendMedia`), and it is how some phones
 * forward a voice note. Anything else sent as a document stays a document —
 * the sender chose "file", not "photo".
 */
export function mediaKindOf(
  type: string,
  mimetype: string | null | undefined,
): MediaKind | null {
  const t = type.toLowerCase();
  if (t === "ptt" || t === "voice") return "voice";
  if (t === "audio") return "audio";
  if (t === "image" || t === "sticker") return "image";
  if (t === "video") return "video";
  if (t === "document") {
    return kindFromMimetype(mimetype) === "audio" ? "audio" : "document";
  }
  return kindFromMimetype(mimetype);
}

/* -------------------- Deriving the type from a payload -------------------- */

type Loose = Record<string, unknown>;

function rec(v: unknown): Loose | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Loose) : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** GOWS `Info.MediaType` → our vocabulary. Deliberately only media kinds:
 *  `url` (a link preview) and `vcard` also appear there and are NOT files. */
const INFO_MEDIA_TYPE: Record<string, string> = {
  ptt: "ptt",
  audio: "audio",
  image: "image",
  video: "video",
  gif: "video",
  document: "document",
  sticker: "sticker",
};

/** Protobuf wrappers that hold the real message one level down. */
const PROTO_WRAPPERS = [
  "ephemeralMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
  "documentWithCaptionMessage",
];

/** The media node inside a raw WhatsApp message, and what kind it is. */
function protoMedia(
  msg: Loose | null,
  depth = 0,
): { type: string; node: Loose } | null {
  if (!msg || depth > 3) return null;
  const audio = rec(msg.audioMessage);
  if (audio) {
    // GOWS marshals the Go field name (`PTT`); NOWEB uses the proto name.
    const ptt = audio.PTT === true || audio.ptt === true;
    return { type: ptt ? "ptt" : "audio", node: audio };
  }
  const simple: [string, string][] = [
    ["imageMessage", "image"],
    ["videoMessage", "video"],
    ["documentMessage", "document"],
    ["stickerMessage", "sticker"],
  ];
  for (const [key, type] of simple) {
    const node = rec(msg[key]);
    if (node) return { type, node };
  }
  for (const w of PROTO_WRAPPERS) {
    const wrapper = rec(msg[w]);
    const inner = rec(wrapper?.message) ?? rec(wrapper?.Message);
    const found = protoMedia(inner, depth + 1);
    if (found) return found;
  }
  return null;
}

/** Just the fields `deriveMessageType` reads — both the typed webhook payload
 *  and a raw history record satisfy it. */
export type MediaPayload = {
  type?: unknown;
  hasMedia?: unknown;
  media?: unknown;
  _data?: unknown;
};

function rawMessageOf(p: MediaPayload): Loose | null {
  const data = rec(p._data);
  return rec(data?.Message) ?? rec(data?.message);
}

/**
 * The `message_type` to store for a WAHA message. See the header for the
 * order and why. Returns "chat" only when nothing suggests an attachment.
 */
export function deriveMessageType(p: MediaPayload): string {
  const explicit = str(p.type)?.toLowerCase() ?? "";
  if (explicit && explicit !== "chat") {
    return explicit === "voice" ? "ptt" : explicit;
  }

  const data = rec(p._data);
  const dataType = str(data?.type)?.toLowerCase() ?? "";
  if (dataType && dataType !== "chat" && (isMediaType(dataType) || !explicit)) {
    return dataType === "voice" ? "ptt" : dataType;
  }

  const info = rec(data?.Info);
  const infoType = INFO_MEDIA_TYPE[str(info?.MediaType)?.toLowerCase() ?? ""];
  if (infoType) return infoType;

  const proto = protoMedia(rawMessageOf(p));
  if (proto) return proto.type;

  const byMime = kindFromMimetype(str(rec(p.media)?.mimetype));
  if (byMime) return byMime;

  if (p.hasMedia === true) return "document";
  return explicit || "chat";
}

/** WhatsApp's own codec for a push-to-talk note, used when nothing says. */
export const VOICE_NOTE_MIMETYPE = "audio/ogg; codecs=opus";

/** The attachment's mimetype, wherever the engine put it. */
export function mediaMimetypeFrom(
  p: MediaPayload,
  messageType?: string,
): string | null {
  const fromMedia = str(rec(p.media)?.mimetype);
  if (fromMedia) return fromMedia;
  const node = protoMedia(rawMessageOf(p))?.node;
  const fromProto = str(node?.mimetype) ?? str(node?.Mimetype);
  if (fromProto) return fromProto;
  const type = messageType ?? deriveMessageType(p);
  return type === "ptt" || type === "voice" ? VOICE_NOTE_MIMETYPE : null;
}

/** The sender's filename — only documents carry a meaningful one. */
export function mediaFilenameFrom(p: MediaPayload): string | null {
  const fromMedia = str(rec(p.media)?.filename);
  if (fromMedia) return fromMedia;
  const node = protoMedia(rawMessageOf(p))?.node;
  return str(node?.fileName) ?? str(node?.FileName) ?? null;
}

/* -------------------- Previews -------------------- */

/** The chat list's line for a message with no text of its own. Matches the
 *  outbound previews in `dashboard/whatsapp/actions.ts`. */
const TYPE_PREVIEW: Record<string, string> = {
  ptt: "🎤 הודעה קולית",
  voice: "🎤 הודעה קולית",
  audio: "🎧 קובץ שמע",
  image: "📷 תמונה",
  video: "🎥 סרטון",
  document: "📎 קובץ",
  sticker: "🙂 מדבקה",
  location: "📍 מיקום",
  vcard: "👤 איש קשר",
  multi_vcard: "👤 אנשי קשר",
  poll_creation: "📊 סקר",
  revoked: "🚫 ההודעה נמחקה",
  call_log: "📞 שיחה",
};

/**
 * What the conversation list shows for the latest message.
 *
 * A caption wins, prefixed with the attachment's icon so "see attached" reads
 * as a photo, not a text. Without one, the type speaks — this is what used to
 * be blank for every voice note. Null for an empty text message.
 */
export function messagePreviewText(
  type: string,
  body: string | null | undefined,
): string | null {
  const t = type.toLowerCase();
  const text = body?.trim() ? body.trim() : null;
  const label = TYPE_PREVIEW[t];
  if (text) {
    if (isMediaType(t) && label) return `${label.split(" ")[0]} ${text}`;
    return text;
  }
  return label ?? null;
}

/** What a bubble says when it has neither text nor a file to show. */
export function describeMessageType(type: string): string {
  return messagePreviewText(type, null) ?? "הודעה שאינה נתמכת";
}

/* -------------------- Merging a late echo onto an existing row -------------- */

/**
 * Is `incoming` a more specific type than what is stored?
 *
 * `chat` is what every voice note was stored as before this fix, and what a
 * history import wrote when it could not tell. `audio` → `ptt` is our own
 * outbound voice note meeting its WAHA echo, which knows it went out as a real
 * push-to-talk note. Anything else is left alone: a stored type is never
 * downgraded by a later, vaguer payload.
 */
export function upgradeMessageType(
  existing: string,
  incoming: string,
): string | null {
  if (!incoming || incoming === existing) return null;
  if (existing === "chat" && incoming !== "chat") return incoming;
  if (existing === "audio" && incoming === "ptt") return incoming;
  return null;
}

export type StoredMediaFields = {
  message_type: string;
  media_url: string | null;
  /** Absent when the §13.2 migration has not been applied yet. */
  media_mimetype?: string | null;
  media_filename?: string | null;
};

export type IncomingMediaFields = {
  messageType: string;
  mediaUrl: string | null;
  mimetype: string | null;
  filename: string | null;
};

/**
 * The columns to fill on a row that already exists.
 *
 * Fill-only, never overwrite: the webhook and the history import both reach
 * rows written earlier (by our own send, by a previous import, or by the build
 * that stored voice notes as `chat`), and whatever those got right stays.
 */
export function mediaPatch(
  existing: StoredMediaFields,
  incoming: IncomingMediaFields,
): Record<string, string> {
  const patch: Record<string, string> = {};
  const type = upgradeMessageType(existing.message_type, incoming.messageType);
  if (type) patch.message_type = type;
  if (!existing.media_url && incoming.mediaUrl) {
    patch.media_url = incoming.mediaUrl;
  }
  if ("media_mimetype" in existing && !existing.media_mimetype && incoming.mimetype) {
    patch.media_mimetype = incoming.mimetype;
  }
  if ("media_filename" in existing && !existing.media_filename && incoming.filename) {
    patch.media_filename = incoming.filename;
  }
  return patch;
}

/**
 * Is this Supabase error "the §13.2 columns are not there yet"?
 *
 * Migrations on this project are pushed by hand and have lagged deploys
 * before. A write that names `media_mimetype` on a database without it fails
 * outright — which on the webhook means the MESSAGE is lost, not just its
 * attachment. Every reader and writer of the new columns therefore retries
 * with the old column set when this says so.
 */
export function isMissingMediaColumnError(
  err: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!err) return false;
  const msg = err.message ?? "";
  if (!/media_(path|mimetype|filename)/.test(msg)) return false;
  return (
    err.code === "42703" ||
    err.code === "PGRST204" ||
    /does not exist|could not find/i.test(msg)
  );
}

/* -------------------- Serving -------------------- */

const EXTENSIONS: Record<string, string> = {
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/webm": "webm",
  "audio/wav": "wav",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/3gpp": "3gp",
  "video/webm": "webm",
  "application/pdf": "pdf",
};

/** Bare mimetype, parameters dropped: "audio/ogg; codecs=opus" → "audio/ogg". */
export function baseMimetype(mimetype: string | null | undefined): string {
  return (mimetype ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/** File extension for a stored object. Cosmetic — the object also carries its
 *  content type — but it makes the bucket browsable by a human. */
export function extensionForMimetype(mimetype: string | null | undefined): string {
  return EXTENSIONS[baseMimetype(mimetype)] ?? "bin";
}

const GENERIC_TYPES = new Set(["", "application/octet-stream", "binary/octet-stream"]);

/**
 * The Content-Type the proxy should answer with.
 *
 * WAHA and storage both fall back to `application/octet-stream` when they do
 * not know, and an `<audio>` element refuses to play that. The mimetype
 * WhatsApp told us at ingest is the better answer then; the message type is
 * the last resort.
 *
 * Parameters are dropped on purpose. `audio/ogg; codecs=opus` is correct, but
 * some Safari builds reject a type they only half-recognise, and nothing
 * downstream needs the codec spelled out.
 */
export function resolveContentType(
  served: string | null | undefined,
  stored: string | null | undefined,
  messageType: string,
): string {
  const s = baseMimetype(served);
  if (!GENERIC_TYPES.has(s)) return s;
  const st = baseMimetype(stored);
  if (!GENERIC_TYPES.has(st)) return st;
  switch (mediaKindOf(messageType, null)) {
    case "voice":
    case "audio":
      return "audio/ogg";
    case "image":
      return "image/jpeg";
    case "video":
      return "video/mp4";
    default:
      return "application/octet-stream";
  }
}

/** Types safe to render inline from our origin. SVG is an image that can run
 *  script, so it downloads instead. */
export function isInlineSafe(contentType: string): boolean {
  const t = baseMimetype(contentType);
  if (t === "image/svg+xml") return false;
  return t.startsWith("image/") || t.startsWith("audio/") || t.startsWith("video/");
}

/**
 * Parse a single-range `Range: bytes=…` header.
 *
 * Safari (macOS and iOS) will not play an `<audio>` or `<video>` whose server
 * ignores byte ranges — it asks for `bytes=0-1` first and gives up on a 200.
 * Returns null to mean "serve the whole thing" (no header, or a multi-range
 * request we do not bother with), or "unsatisfiable" for a 416.
 */
export function parseByteRange(
  header: string | null | undefined,
  size: number,
): { start: number; end: number } | "unsatisfiable" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a, b] = m;
  if (!a && !b) return null;
  let start: number;
  let end: number;
  if (!a) {
    // Suffix form: the last N bytes.
    const n = Number(b);
    if (n === 0) return "unsatisfiable";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(a);
    end = b ? Math.min(Number(b), size - 1) : size - 1;
  }
  if (start >= size || start > end) return "unsatisfiable";
  return { start, end };
}
