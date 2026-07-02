/* ===========================================================================
 * Hebrew invitation email helper.
 * Uses the shared Resend client (Spec 10.2).
 * ========================================================================= */

import { sendResendEmail, isResendConfigured } from "@/lib/email/resend-client";

export function buildInvitationUrl(token: string): string {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.VERCEL_URL ??
    "http://localhost:3000";
  const normalised = base.startsWith("http") ? base : `https://${base}`;
  return `${normalised}/dashboard/invitations/${token}`;
}

export async function sendInvitationEmail(input: {
  toEmail: string;
  teamName: string;
  inviterName: string;
  inviteUrl: string;
  roleName: string;
}): Promise<{ sent: boolean; reason?: string }> {
  if (!isResendConfigured()) {
    return {
      sent: false,
      reason: "RESEND_API_KEY / RESEND_FROM_EMAIL not configured",
    };
  }

  const inviterLine = input.inviterName
    ? `${input.inviterName} הזמינ/ה אותך`
    : "הוזמנת";
  const roleLine = input.roleName ? `כ${input.roleName}` : "";
  const subject = `הזמנה להצטרף לצוות ${input.teamName}`;
  const text = [
    `שלום,`,
    ``,
    `${inviterLine} להצטרף לצוות "${input.teamName}" ב-LabelCRM ${roleLine}.`,
    ``,
    `לחץ כאן כדי לקבל את ההזמנה:`,
    input.inviteUrl,
    ``,
    `אם לא ציפית להזמנה זו, אפשר להתעלם מהמייל.`,
    `קישור ההזמנה תקף ל-14 ימים.`,
  ].join("\n");

  const html = `<!doctype html>
<html dir="rtl" lang="he">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;background:#F4F5F8;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#0F1115;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border-radius:16px;padding:32px;text-align:right;">
    <h1 style="margin:0 0 12px;font-size:22px;">הזמנה להצטרף לצוות</h1>
    <p style="margin:0 0 20px;color:#4B5563;line-height:1.55;">
      ${escapeHtml(inviterLine)} להצטרף לצוות <strong>${escapeHtml(input.teamName)}</strong> ב-LabelCRM${
        input.roleName ? ` ${escapeHtml(roleLine)}` : ""
      }.
    </p>
    <a href="${input.inviteUrl}" style="display:inline-block;background:#7C5CFF;color:#fff;font-weight:600;padding:12px 24px;border-radius:9999px;text-decoration:none;">
      קבלת ההזמנה
    </a>
    <p style="margin:24px 0 0;color:#6B7280;font-size:13px;line-height:1.55;">
      אם הכפתור לא עובד, העתק/י את הקישור הבא לדפדפן:
      <br />
      <span style="word-break:break-all;color:#7C5CFF;" dir="ltr">${input.inviteUrl}</span>
    </p>
    <p style="margin:24px 0 0;color:#9CA3AF;font-size:12px;line-height:1.55;">
      אם לא ציפית להזמנה זו, אפשר להתעלם מהמייל. קישור ההזמנה תקף ל-14 ימים.
    </p>
  </div>
</body>
</html>`;

  const res = await sendResendEmail({
    to: input.toEmail,
    subject,
    text,
    html,
  });
  if (!res.sent) return { sent: false, reason: res.reason };
  return { sent: true };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
