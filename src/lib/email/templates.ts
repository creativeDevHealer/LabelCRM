/**
 * Branded transactional email templates (RTL Hebrew).
 *
 * Returns both HTML and a plain-text fallback so clients that strip HTML
 * still show something readable. Server-only (no imports), but pure — safe
 * to unit-test.
 */

const BRAND = "Label";
const PRIMARY = "#5C4DFF";
const FG = "#0F1115";
const MUTED = "#6B7280";
const BG = "#F5F6FA";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export type BrandedEmail = { html: string; text: string };

export function renderBrandedEmail(opts: {
  heading: string;
  paragraphs: string[];
  cta?: { label: string; url: string };
  tone?: "default" | "warning";
}): BrandedEmail {
  const accent = opts.tone === "warning" ? "#D97706" : PRIMARY;
  const paras = opts.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:${FG};">${escapeHtml(
          p,
        )}</p>`,
    )
    .join("");

  const button = opts.cta
    ? `<a href="${escapeHtml(opts.cta.url)}" style="display:inline-block;margin-top:8px;background:${accent};color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 26px;border-radius:14px;">${escapeHtml(
        opts.cta.label,
      )}</a>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body style="margin:0;padding:0;background:${BG};">
  <div style="max-width:520px;margin:0 auto;padding:32px 16px;">
    <div style="text-align:right;margin-bottom:20px;">
      <span style="font-size:22px;font-weight:800;color:${accent};">${BRAND}</span>
    </div>
    <div style="background:#ffffff;border-radius:20px;padding:28px 26px;box-shadow:0 6px 24px rgba(15,17,21,0.06);">
      <h1 style="margin:0 0 16px;font-size:20px;font-weight:800;color:${FG};text-align:right;">${escapeHtml(
        opts.heading,
      )}</h1>
      <div style="text-align:right;">${paras}${button}</div>
    </div>
    <p style="margin:18px 0 0;text-align:center;font-size:12px;color:${MUTED};">${BRAND} CRM · הודעה אוטומטית</p>
  </div>
</body>
</html>`;

  const text = [
    opts.heading,
    "",
    ...opts.paragraphs,
    opts.cta ? `\n${opts.cta.label}: ${opts.cta.url}` : "",
  ]
    .join("\n")
    .trim();

  return { html, text };
}
