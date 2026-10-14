/**
 * Branded transactional email templates (RTL Hebrew).
 *
 * Returns both HTML and a plain-text fallback so clients that strip HTML
 * still show something readable. Server-only (no imports), but pure — safe
 * to unit-test.
 *
 * Layout follows the client's reference design (6-10-2026.pdf): brand
 * gradient strip, centred logo, optional status badge, heading, intro, a
 * details card, gradient CTA, optional support note, and a footer with the
 * small logo, tagline and copyright.
 *
 * Email-client rules this follows:
 *   - Gmail drops attributes on <html>/<body>, so `dir="rtl"` is repeated on
 *     every block — with it only on <html>, Hebrew sentences holding English
 *     names and URLs rendered scrambled.
 *   - Tables, not divs, for layout: Outlook desktop ignores most CSS. Every
 *     gradient also carries a solid `background-color` for clients (Outlook)
 *     that drop `background-image`.
 *   - The logo is a PNG (public/assets/email/logo.png, rendered from
 *     logo.svg at 3×): Gmail and Outlook do not display SVG. Ours rather than
 *     the CDN link in the reference, so the email has no third-party host.
 */

const BRAND = "Label";
const FONT = "Arial, Helvetica, sans-serif";
const PAGE_BG = "#F7F8FC";
const HEADING = "#18181B";
const BODY = "#62626B";
const LABEL = "#92929D";
const ACCENT = "#776CE8";
const BADGE_BG = "#F3F0FF";
const CARD_BG = "#FAF9FF";
const CARD_BORDER = "#EFECFF";
const ROW_RULE = "#ECEAF5";
const RULE = "#F0F0F5";
const WARNING = "#D97706";
const STRIP =
  "linear-gradient(90deg, #B9E9FF 0%, #8FA8FF 30%, #A78BFA 60%, #E99DDF 100%)";
const BUTTON =
  "linear-gradient(90deg, #8FA8FF 0%, #A78BFA 50%, #E99DDF 100%)";
const BUTTON_SOLID = "#A78BFA";
const TAGLINE = "פחות לרדוף אחרי העסק. יותר לנהל אותו.";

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

/** A labelled fact shown in the details card, e.g. meeting / time / place. */
export type EmailDetail = { label: string; value: string; href?: string };

export function renderBrandedEmail(opts: {
  heading: string;
  paragraphs: string[];
  /** Small pill above the heading, e.g. "תזכורת". */
  badge?: string;
  /** One-time code shown large in a card, e.g. a signup OTP. */
  code?: string;
  details?: EmailDetail[];
  cta?: { label: string; url: string };
  /** Muted closing lines in the grey band above the footer. */
  supportNote?: string;
  tone?: "default" | "warning";
}): BrandedEmail {
  const warning = opts.tone === "warning";
  const logo = `${siteUrl()}/assets/email/logo.png`;

  const badge = opts.badge
    ? `<table role="presentation" dir="rtl" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 20px 0;">
        <tr><td dir="rtl" style="background-color:${warning ? "#FEF3C7" : BADGE_BG};color:${warning ? WARNING : ACCENT};font-size:13px;font-weight:700;padding:8px 14px;border-radius:50px;">${escapeHtml(opts.badge)}</td></tr>
      </table>`
    : "";

  const paras = opts.paragraphs
    .map(
      (p, i) =>
        `<p dir="rtl" style="margin:0 0 ${i === opts.paragraphs.length - 1 ? 28 : 14}px 0;font-size:16px;line-height:27px;color:${BODY};text-align:right;">${escapeHtml(p)}</p>`,
    )
    .join("");

  // Label on the right, value on the left (the reference's ticket card).
  // Values are isolated with dir="auto" so an English meeting title or a URL
  // keeps its own order inside the Hebrew layout.
  const rows = opts.details ?? [];
  const details =
    rows.length > 0
      ? `<table role="presentation" dir="rtl" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:${CARD_BG};border:1px solid ${CARD_BORDER};border-radius:16px;margin-bottom:28px;">
          <tr><td dir="rtl" style="padding:22px 24px;">
            <table role="presentation" dir="rtl" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;">
              ${rows
                .map((d, i) => {
                  const pad =
                    rows.length === 1
                      ? "0"
                      : i === 0
                        ? "0 0 14px 0"
                        : i === rows.length - 1
                          ? "14px 0 0 0"
                          : "14px 0";
                  const rule = i === 0 ? "" : `border-top:1px solid ${ROW_RULE};`;
                  const value = d.href
                    ? `<a href="${escapeHtml(d.href)}" dir="auto" style="color:${ACCENT};text-decoration:underline;word-break:break-all;">${escapeHtml(d.value)}</a>`
                    : `<span dir="auto">${escapeHtml(d.value)}</span>`;
                  return `<tr>
                    <td dir="rtl" valign="top" style="padding:${pad};${rule}font-size:13px;color:${LABEL};text-align:right;white-space:nowrap;">${escapeHtml(d.label)}</td>
                    <td dir="rtl" align="left" valign="top" style="padding:${pad};${rule}padding-right:16px;font-size:14px;font-weight:700;color:${HEADING};text-align:left;">${value}</td>
                  </tr>`;
                })
                .join("")}
            </table>
          </td></tr>
        </table>`
      : "";

  // letter-spacing also trails the last digit, so the matching padding-left
  // keeps the code optically centred. dir="ltr" stops RTL from reordering it.
  const code = opts.code
    ? `<table role="presentation" dir="rtl" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:${CARD_BG};border:1px solid ${CARD_BORDER};border-radius:16px;margin-bottom:28px;">
        <tr><td align="center" style="padding:24px 16px;">
          <p dir="rtl" style="margin:0 0 10px 0;font-size:13px;color:${LABEL};text-align:center;">קוד האימות שלך</p>
          <p dir="ltr" style="margin:0;padding-left:10px;font-family:${FONT};font-size:36px;line-height:44px;font-weight:700;letter-spacing:10px;color:${ACCENT};text-align:center;">${escapeHtml(opts.code)}</p>
        </td></tr>
      </table>`
    : "";

  const button = opts.cta
    ? `<table role="presentation" dir="rtl" width="100%" cellspacing="0" cellpadding="0" border="0">
        <tr><td align="center" bgcolor="${warning ? WARNING : BUTTON_SOLID}" style="border-radius:12px;background-color:${warning ? WARNING : BUTTON_SOLID};${warning ? "" : `background-image:${BUTTON};`}">
          <a href="${escapeHtml(opts.cta.url)}" style="display:block;padding:15px 24px;font-family:${FONT};font-size:16px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:12px;">${escapeHtml(opts.cta.label)}</a>
        </td></tr>
      </table>`
    : "";

  const support = opts.supportNote
    ? `<tr><td dir="rtl" style="padding:24px 36px;background-color:#FAFAFD;border-top:1px solid ${RULE};font-size:13px;line-height:22px;color:#85858F;text-align:right;">${escapeHtml(opts.supportNote)}</td></tr>`
    : "";

  const year = new Date().getFullYear();

  const html = `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>${escapeHtml(opts.heading)} | ${BRAND}</title></head>
<body dir="rtl" style="margin:0;padding:0;background-color:${PAGE_BG};font-family:${FONT};direction:rtl;text-align:right;">
  <table role="presentation" dir="rtl" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${PAGE_BG}" style="width:100%;background-color:${PAGE_BG};">
    <tr><td align="center" style="padding:40px 16px;">
      <table role="presentation" dir="rtl" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:600px;background-color:#FFFFFF;border-radius:20px;overflow:hidden;font-family:${FONT};">
        <tr><td style="height:7px;font-size:0;line-height:0;background-color:#A78BFA;background-image:${STRIP};">&nbsp;</td></tr>
        <tr><td align="center" style="padding:30px 36px 24px 36px;border-bottom:1px solid ${RULE};">
          <a href="${siteUrl()}" style="text-decoration:none;"><img src="${logo}" alt="${BRAND}" width="150" height="38" style="display:block;width:150px;max-width:100%;height:auto;margin:0 auto;border:0;outline:none;text-decoration:none;" /></a>
        </td></tr>
        <tr><td dir="rtl" style="padding:36px;text-align:right;">
          ${badge}
          <h1 dir="rtl" style="margin:0 0 16px 0;font-size:27px;line-height:38px;color:${HEADING};font-weight:700;text-align:right;">${escapeHtml(opts.heading)}</h1>
          ${paras}${code}${details}${button}
        </td></tr>
        ${support}
        <tr><td align="center" style="padding:28px 30px 32px 30px;border-top:1px solid ${RULE};">
          <img src="${logo}" alt="${BRAND}" width="90" height="23" style="display:block;width:90px;max-width:100%;height:auto;margin:0 auto 14px auto;border:0;" />
          <p dir="rtl" style="margin:0;font-size:12px;line-height:20px;color:#A1A1AA;text-align:center;">${TAGLINE}</p>
          <p dir="rtl" style="margin:12px 0 0 0;font-size:11px;line-height:18px;color:#BABAC2;text-align:center;">© ${year} ${BRAND}. כל הזכויות שמורות.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    opts.heading,
    "",
    ...opts.paragraphs,
    opts.code ? `\nקוד האימות שלך: ${opts.code}` : "",
    ...rows.map((d) => `${d.label}: ${d.href ?? d.value}`),
    opts.cta ? `\n${opts.cta.label}: ${opts.cta.url}` : "",
    opts.supportNote ? `\n${opts.supportNote}` : "",
    `\n${TAGLINE}`,
  ]
    .join("\n")
    .trim();

  return { html, text };
}
