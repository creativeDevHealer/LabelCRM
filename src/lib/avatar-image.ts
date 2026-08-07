/**
 * What the avatar / logo picker accepts, and why.
 *
 * The cropper rasterises through a canvas (`ctx.drawImage` → `toBlob`), which
 * by definition produces one still frame. An animated GIF therefore uploaded
 * as a single frame — and not even the frame on screen, since `drawImage`
 * captures whichever frame the browser had decoded at that instant. Accepting
 * a format we visibly mishandle is worse than not accepting it.
 *
 * Animating avatars properly would mean either shipping a GIF encoder (this
 * codebase deliberately keeps ~10 runtime deps and hand-rolled the cropper to
 * avoid an image library) or bypassing the crop step for one format, so the
 * picker restricts to formats the cropper can honestly handle.
 *
 * HEIC is excluded on purpose: only Safari can decode it in a canvas, so
 * accepting it would work on the author's Mac and fail silently everywhere
 * else. Users get told to convert instead of meeting an empty crop box.
 *
 * Client-safe (pure).
 */

/** `accept` attribute for the picker. A filter hint only — the OS dialog can
 *  still be switched to "All Files", which is why `avatarFileError` re-checks. */
export const AVATAR_ACCEPT = "image/jpeg,image/png,image/webp";

export const AVATAR_MAX_BYTES = 8 * 1024 * 1024;

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

/**
 * Validate a picked avatar/logo file. Returns a Hebrew message to show the
 * user, or null when the file is fine.
 *
 * GIF and HEIC get their own messages: "unsupported format" tells someone who
 * deliberately picked a GIF nothing they didn't already know, and leaves them
 * guessing whether it's a bug.
 */
export function avatarFileError(file: File): string | null {
  const type = (file.type || "").toLowerCase();
  const ext = extensionOf(file.name);

  if (type === "image/gif" || ext === ".gif") {
    return "קובצי GIF אינם נתמכים לתמונת פרופיל — התמונה נשמרת כפריים בודד ולא מונפשת. יש להעלות JPG, PNG או WEBP.";
  }
  if (type.startsWith("image/heic") || type.startsWith("image/heif") ||
      ext === ".heic" || ext === ".heif") {
    return "קובצי HEIC אינם נתמכים בכל הדפדפנים. יש להמיר ל-JPG ולהעלות שוב.";
  }

  // Some systems report an empty MIME type; fall back to the extension so a
  // legitimate .png isn't rejected for a missing header.
  const typeOk = type ? ALLOWED_TYPES.has(type) : ALLOWED_EXTS.has(ext);
  if (!typeOk) {
    return "פורמט לא נתמך. יש להעלות תמונה מסוג JPG, PNG או WEBP.";
  }

  if (file.size > AVATAR_MAX_BYTES) {
    return `הקובץ גדול מדי (מקסימום ${Math.round(AVATAR_MAX_BYTES / (1024 * 1024))}MB).`;
  }

  return null;
}
