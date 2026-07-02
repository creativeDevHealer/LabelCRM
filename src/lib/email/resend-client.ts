/**
 * Spec 10.2 — shared Resend HTTP client.
 *
 * Domain region (e.g. ap-northeast-1 / Tokyo for uselabel.io) is set in
 * the Resend dashboard per domain — the API base URL stays the same.
 * Server-only.
 */

export type ResendSendInput = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
};

export type ResendSendResult =
  | { sent: true; id: string }
  | { sent: false; reason: string };

export type ResendConfig = {
  apiKey: string;
  fromEmail: string;
};

export function getResendConfig(): ResendConfig | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = process.env.RESEND_FROM_EMAIL?.trim();
  if (!apiKey || !fromEmail) return null;
  return { apiKey, fromEmail };
}

export function isResendConfigured(): boolean {
  return getResendConfig() !== null;
}

export async function sendResendEmail(
  msg: ResendSendInput,
): Promise<ResendSendResult> {
  const cfg = getResendConfig();
  if (!cfg) {
    return {
      sent: false,
      reason: "RESEND_API_KEY or RESEND_FROM_EMAIL not configured",
    };
  }

  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        from: cfg.fromEmail,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        reply_to: msg.replyTo,
      }),
    });
    if (!resp.ok) {
      const body = await resp.text();
      return {
        sent: false,
        reason: `Resend HTTP ${resp.status}: ${body.slice(0, 300)}`,
      };
    }
    const data = (await resp.json()) as { id?: string };
    return { sent: true, id: data.id ?? "" };
  } catch (err) {
    return {
      sent: false,
      reason: err instanceof Error ? err.message : "unknown fetch error",
    };
  }
}
