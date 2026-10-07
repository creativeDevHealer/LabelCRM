/**
 * Branded transactional email templates (RTL Hebrew).
 *
 * Returns both HTML and a plain-text fallback so clients that strip HTML
 * still show something readable. Server-only (no imports), but pure — safe
 * to unit-test.
 *
 * Email-client rules this follows (client request 2026-10-08: real logo, RTL,
 * brand colours and buttons):
 *   - Gmail drops attributes on <html>/<body>, so `dir="rtl"` is repeated on
 *     every block — with it only on <html>, Hebrew sentences holding English
 *     names and URLs rendered scrambled.
 *   - Tables, not divs, for layout: Outlook desktop ignores most CSS.
 *   - The logo is a PNG (public/assets/email/logo.png, rendered from
 *     logo.svg at 3×): Gmail and Outlook do not display SVG.
 *   - Colours mirror globals.css: brand lavender buttons as in the app, the
 *     darker accessible shade for link text.
 */

const BRAND = "Label";
const PRIMARY = "#8B9BFF"; // --color-primary
const PRIMARY_TEXT = "#5566E0"; // --color-primary-accessible
const PRIMARY_BG = "#F1EEFF"; // --color-primary-bg
const FG = "#0E1015"; // --color-fg
const MUTED = "#6B7280";
const BG = "#F7F7FC";
const BORDER = "#ECEDF3";
const WARNING = "#D97706";
const FONT = "'Segoe UI', Arial, Helvetica, sans-serif";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://www.uselabel.io").replace(
    /\/+$/,
    "",
  );
}

export type BrandedEmail = { html: string; text: string };

/** A labelled fact shown in the details panel, e.g. meeting / time / place. */
export type EmailDetail = { label: string; value: string; href?: string };

export function renderBrandedEmail(opts: {
  heading: string;
  paragraphs: string[];
  details?: EmailDetail[];
  cta?: { label: string; url: string };
  tone?: "default" | "warning";
}): BrandedEmail {
  const buttonBg = opts.tone === "warning" ? WARNING : PRIMARY;

  const paras = opts.paragraphs
    .map(
      (p) =>
        `<p dir="rtl" style="margin:0 0 14px;font-size:15px;line-height:1.7;color:${FG};text-align:right;">${escapeHtml(
          p,
        )}</p>`,
    )
    .join("");

  // Values are isolated with dir="auto" so an English meeting title or a URL
  // keeps its own order inside the Hebrew layout.
  const details =
    opts.details && opts.details.length > 0
      ? `<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;background:${PRIMARY_BG};border-radius:14px;">
          ${opts.details
            .map((d, i) => {
              const value = d.href
                ? `<a href="${escapeHtml(d.href)}" dir="auto" style="color:${PRIMARY_TEXT};text-decoration:underline;word-break:break-all;">${escapeHtml(d.value)}</a>`
                : `<span dir="auto">${escapeHtml(d.value)}</span>`;
              const top = i === 0 ? "16px" : "10px";
              const bottom = i === opts.details!.length - 1 ? "16px" : "0";
              return `<tr><td dir="rtl" align="right" style="padding:${top} 18px ${bottom};text-align:right;">
                <div style="font-size:12.5px;color:${MUTED};line-height:1.4;">${escapeHtml(d.label)}</div>
                <div style="font-size:15px;font-weight:700;color:${FG};line-height:1.5;">${value}</div>
              </td></tr>`;
            })
            .join("")}
        </table>`
      : "";

  const button = opts.cta
    ? `<table role="presentation" dir="rtl" cellpadding="0" cellspacing="0" style="margin-top:6px;">
        <tr><td align="center" bgcolor="${buttonBg}" style="border-radius:16px;background:${buttonBg};">
          <a href="${escapeHtml(opts.cta.url)}" style="display:inline-block;padding:13px 30px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:16px;">${escapeHtml(
            opts.cta.label,
          )}</a>
        </td></tr>
      </table>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${escapeHtml(
    opts.heading,
  )}</title></head>
<body dir="rtl" style="margin:0;padding:0;background:${BG};">
  <table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" bgcolor="${BG}" style="background:${BG};font-family:${FONT};">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
        <tr><td dir="rtl" align="right" style="padding:0 4px 20px;text-align:right;">
          <a href="${siteUrl()}" style="text-decoration:none;"><img src="${siteUrl()}/assets/email/logo.png" width="112" height="28" alt="${BRAND}" style="display:block;border:0;width:112px;height:28px;" /></a>
        </td></tr>
        <tr><td dir="rtl" align="right" bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${BORDER};border-radius:20px;padding:28px 26px;text-align:right;">
          <h1 dir="rtl" style="margin:0 0 16px;font-size:20px;font-weight:800;line-height:1.4;color:${FG};text-align:right;">${escapeHtml(
            opts.heading,
          )}</h1>
          ${paras}${details}${button}
        </td></tr>
        <tr><td dir="rtl" align="center" style="padding:18px 0 0;font-size:12px;color:${MUTED};text-align:center;">${BRAND} CRM · הודעה אוטומטית</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    opts.heading,
    "",
    ...opts.paragraphs,
    ...(opts.details ?? []).map((d) => `${d.label}: ${d.href ?? d.value}`),
    opts.cta ? `\n${opts.cta.label}: ${opts.cta.url}` : "",
  ]
    .join("\n")
    .trim();

  return { html, text };
}
