/**
 * Spec 8 — Files & Attachments policy.
 *
 *   Allowed: PDF, Images, Excel files
 *   Actions: Open, Download
 *
 * This module is the single source of truth for both:
 *   - the `accept=` string used by every `<input type="file">` in the
 *     dashboard so the OS file picker only offers spec-allowed types
 *   - the `isAllowedAttachmentFile()` predicate run after the picker
 *     closes (browsers honour `accept` as a hint, not a guarantee —
 *     drag-and-drop and some legacy browsers ignore it entirely)
 *
 * Image coverage: jpeg / png / gif / webp / svg / heic / heif. Excel
 * coverage: classic .xls + modern .xlsx + Excel CSV exports. PDF is
 * application/pdf.
 *
 * The `MAX_ATTACHMENT_BYTES` cap is independent of the type list —
 * callers that want a tighter cap (e.g. NewDocumentDialog's PDF-only
 * 10MB limit) impose it on top.
 */

export const ALLOWED_ATTACHMENT_MIMES: readonly string[] = [
  // PDFs
  "application/pdf",
  // Images
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "image/heic",
  "image/heif",
  // Excel
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.template",
  "application/vnd.ms-excel.sheet.macroEnabled.12",
  "application/vnd.ms-excel.sheet.binary.macroEnabled.12",
  "text/csv",
];

export const ALLOWED_ATTACHMENT_EXTENSIONS: readonly string[] = [
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".svg",
  ".heic",
  ".heif",
  ".xls",
  ".xlsx",
  ".xlsm",
  ".xlsb",
  ".xltx",
  ".csv",
];

/**
 * Value for `<input type="file" accept="…" />`. Includes both MIMEs
 * and extensions so it works across browsers + file managers that
 * only honour one or the other.
 */
export const ALLOWED_ATTACHMENT_ACCEPT: string = [
  ...ALLOWED_ATTACHMENT_MIMES,
  ...ALLOWED_ATTACHMENT_EXTENSIONS,
].join(",");

/** 25MB — generous, but blocks accidental uploads of huge files
 *  while still allowing reasonable PDFs and image batches. Callers
 *  free to impose a tighter limit on top. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/**
 * Post-pick / post-drop validation. The browser's `accept=` is only
 * a UI hint, so this is the authoritative check. Returns the first
 * problem found, or null when the file passes.
 */
export function validateAttachmentFile(file: File): string | null {
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return "הקובץ גדול מ-25MB";
  }
  if (isAllowedAttachmentFile(file)) return null;
  return "סוג הקובץ לא נתמך. ניתן להעלות PDF, תמונות או קבצי Excel.";
}

/**
 * True when the file's type OR extension matches the allow-list.
 * Permissive OR (not AND) because some sources don't set a mime type
 * at all — drag-and-drop from a poorly-configured server, copy-paste
 * from a screenshot, etc. — and we don't want to reject obvious-
 * looking files just because the browser didn't tag them.
 */
export function isAllowedAttachmentFile(file: File): boolean {
  if (file.type && ALLOWED_ATTACHMENT_MIMES.includes(file.type)) return true;
  const lowered = file.name.toLowerCase();
  return ALLOWED_ATTACHMENT_EXTENSIONS.some((ext) => lowered.endsWith(ext));
}

/**
 * Force a browser download of `url` with a sensible filename, even
 * for resources that would otherwise open inline (PDFs and images).
 *
 * Implementation: a temporary <a download> click. Falls back to a
 * tab open if the browser refuses the synthetic click (rare;
 * happens in some embedded webviews).
 */
export function triggerAttachmentDownload(url: string, filename?: string) {
  try {
    const a = document.createElement("a");
    a.href = url;
    if (filename) a.download = filename;
    a.rel = "noopener noreferrer";
    a.target = "_self";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/**
 * Download `url` saved under `filename` — the ORIGINAL (possibly Hebrew)
 * name the user uploaded.
 *
 * Storage keys are internal ASCII ids (see `lib/storage-key`), and browsers
 * ignore `<a download>` on a cross-origin URL such as a Supabase signed /
 * public URL, so a plain link would save the file under its key. Fetching
 * into a same-origin blob: URL makes the `download` name stick. Falls back
 * to the plain link if the fetch fails (CORS, network).
 */
export async function downloadAttachmentAs(
  url: string,
  filename: string,
): Promise<void> {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blobUrl = URL.createObjectURL(await res.blob());
    triggerAttachmentDownload(blobUrl, filename);
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  } catch {
    triggerAttachmentDownload(url, filename);
  }
}
