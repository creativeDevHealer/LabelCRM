/**
 * Spec 10.2 — all outbound CRM email via Resend when env is configured.
 * No per-user "plugin" connect step — ops configures RESEND_* once.
 *
 * Auth emails (signup OTP, password reset) are handled separately by
 * /api/auth/hooks/send-email (Supabase Send Email Hook).
 *
 * Server-only.
 */

import {
  isResendConfigured,
  sendResendEmail,
} from "@/lib/email/resend-client";

export type EmailSendResult =
  | { sent: true; provider: "resend"; id: string }
  | { sent: false; fallback: "mailto"; reason: string };

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
};

export async function sendEmail(msg: EmailMessage): Promise<EmailSendResult> {
  if (!isResendConfigured()) {
    return {
      sent: false,
      fallback: "mailto",
      reason: "RESEND_API_KEY or RESEND_FROM_EMAIL not configured",
    };
  }

  const res = await sendResendEmail(msg);
  if (!res.sent) {
    return { sent: false, fallback: "mailto", reason: res.reason };
  }
  return { sent: true, provider: "resend", id: res.id };
}

/** Alias — all system/transactional app email uses the same path. */
export const sendSystemEmail = sendEmail;

export function buildMailtoUrl(msg: EmailMessage): string {
  const params = new URLSearchParams();
  if (msg.subject) params.set("subject", msg.subject);
  if (msg.text) params.set("body", msg.text);
  return `mailto:${msg.to}?${params.toString()}`;
}

export { isResendConfigured, getResendConfig } from "@/lib/email/resend-client";
