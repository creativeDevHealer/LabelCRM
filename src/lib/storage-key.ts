/**
 * Storage object keys for user-uploaded files.
 *
 * Supabase Storage only accepts object keys drawn from a narrow ASCII
 * allow-list (letters, digits and a handful of punctuation marks). Anything
 * else — Hebrew letters, niqqud, em-dashes, smart quotes, emoji — fails the
 * upload with "Invalid key". Building the key from the user's raw filename is
 * what made "הצעת מחיר.pdf" fail while "quote.pdf" worked.
 *
 * The rule therefore is: the ORIGINAL filename is display data and lives on
 * the DB row (`file_name`, `name`, …); the storage key is an internal,
 * collision-free identifier that never contains the raw name. We keep an
 * ASCII slug of the name when there is one so the bucket stays readable for
 * English names, and a timestamp + random suffix so two uploads of the same
 * name never collide.
 */

/** Longest ASCII slug of the base name kept in the key. */
const MAX_SLUG = 60;
/** Longest extension we keep — anything longer is not a real extension. */
const MAX_EXT = 10;

/** Lower-cased ASCII extension of `filename` (no dot), or "" when there is
 *  none or it isn't plain ASCII alphanumerics. */
export function safeExtension(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  const ext = base.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]+$/.test(ext) && ext.length <= MAX_EXT ? ext : "";
}

/** ASCII-only slug of the filename without its extension. Hebrew (and any
 *  other non-ASCII) characters are dropped, so a fully-Hebrew name yields "". */
export function asciiSlug(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return stem
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/[._-]+$/g, "");
}

function randomSuffix(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID().replace(/-/g, "").slice(0, 8);
  }
  return Math.random().toString(36).slice(2, 10).padEnd(8, "0");
}

/**
 * Storage-safe file name: `<timestamp>_<random>[_<ascii slug>][.<ext>]`.
 * Always matches /^[A-Za-z0-9._-]+$/.
 */
export function buildStorageFileName(
  filename: string,
  opts: { now?: number; random?: string } = {},
): string {
  const now = opts.now ?? Date.now();
  const rand = (opts.random ?? randomSuffix()).replace(/[^A-Za-z0-9]/g, "");
  const slug = asciiSlug(filename);
  const ext = safeExtension(filename);
  return `${now}_${rand}${slug ? `_${slug}` : ""}${ext ? `.${ext}` : ""}`;
}

/**
 * Full object key: `<folder>/<folder>/…/<storage-safe file name>`. The folder
 * segments are ids we generate (user / contact / item uuids), so they are
 * already key-safe; empty segments are skipped.
 */
export function buildStorageObjectKey(
  folders: readonly string[],
  filename: string,
  opts: { now?: number; random?: string } = {},
): string {
  return [...folders.filter(Boolean), buildStorageFileName(filename, opts)].join(
    "/",
  );
}

/** Hebrew message shown when the storage layer rejects an upload. The raw
 *  Supabase error ("Invalid key", "The resource already exists", …) is
 *  English and technical, so callers log it and surface this instead. */
export const UPLOAD_FAILED_MESSAGE = "העלאת הקובץ נכשלה. נסו שוב.";
