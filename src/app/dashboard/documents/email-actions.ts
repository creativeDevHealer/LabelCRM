"use server";

import { sendEmail, buildMailtoUrl } from "@/lib/email/send";

/**
 * Spec 10.2 — server action that tries to send an email via Resend,
 * and on failure returns a mailto fallback URL the client can navigate
 * to. The component doesn't need to know about the Resend config /
 * env vars — it just calls this and reacts to the result.
 */
export async function sendDocumentSignatureEmailAction(opts: {
  to: string;
  recipientName: string;
  docTitle: string;
  docNumber: string;
  signUrl: string;
}): Promise<
  | { sent: true; provider: string }
  | { sent: false; mailtoUrl: string; reason: string }
> {
  const subject = `חתימה דיגיטלית: ${opts.docTitle || opts.docNumber}`;
  const text = `שלום ${opts.recipientName || ""},\n\nנשלח אליך מסמך לחתימה.\nליחצו כאן לחתימה: ${opts.signUrl}\n`;
  const msg = { to: opts.to, subject, text };

  const res = await sendEmail(msg);
  if (res.sent) {
    return { sent: true, provider: res.provider };
  }
  return {
    sent: false,
    mailtoUrl: buildMailtoUrl(msg),
    reason: res.reason,
  };
}
