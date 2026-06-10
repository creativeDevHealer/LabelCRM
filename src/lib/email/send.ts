/**
 * Spec 10.2 — Email send from CRM.
 *
 * Two-layered behavior:
 *   - WHEN the Resend API key is configured AND the user has the
 *     `email-resend` integration in `connected` state → send via
 *     Resend's HTTP API.
 *   - WHEN either is missing → return `{ sent: false, fallback: "mailto" }`
 *     so the caller renders a `mailto:` link instead.
 *
 * Why Resend over Gmail OAuth: Resend ships in ~1 day, no Google
 * verification dance, no per-user token management. Tradeoff is that
 * emails come from your verified domain (no-reply@yourdomain.com)
 * not the user's personal address. If/when the client wants
 * "send as me" behavior, swap this for a Gmail/Outlook OAuth flow
 * using the same `EmailSendResult` contract.
 *
 * Server-only.
 */

import { createClient } from "@/lib/supabase/server";

export type EmailSendResult =
  | { sent: true; provider: "resend"; id: string }
  | { sent: false; fallback: "mailto"; reason: string };

export type EmailMessage = {
  to: string;
  subject: string;
  /** Plain-text body. HTML mode can be added later via an `html` prop. */
  text: string;
  /** Optional `replyTo` — useful for "user A's email forwards from
   *  the no-reply domain but replies route back to them". */
  replyTo?: string;
};

/**
 * Top-level entry. Returns one of the EmailSendResult variants — the
 * caller decides what to render. The function never throws on
 * configuration issues; it returns `sent: false, fallback: "mailto"`
 * with a `reason` so the UI can show the right state.
 */
export async function sendEmail(msg: EmailMessage): Promise<EmailSendResult> {
  // 1. Env var present?
  const apiKey = process.env.RESEND_API_KEY;
  const fromAddr = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !fromAddr) {
    return {
      sent: false,
      fallback: "mailto",
      reason: "RESEND_API_KEY or RESEND_FROM_EMAIL not configured",
    };
  }

  // 2. User has connected the email integration?
  const connected = await isEmailIntegrationConnected();
  if (!connected) {
    return {
      sent: false,
      fallback: "mailto",
      reason: "email-resend integration not connected for this workspace",
    };
  }

  // 3. Fire the actual Resend call.
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        reply_to: msg.replyTo,
      }),
    });
    if (!resp.ok) {
      const body = await resp.text();
      return {
        sent: false,
        fallback: "mailto",
        reason: `Resend HTTP ${resp.status}: ${body.slice(0, 200)}`,
      };
    }
    const data = (await resp.json()) as { id?: string };
    return { sent: true, provider: "resend", id: data.id ?? "" };
  } catch (err) {
    return {
      sent: false,
      fallback: "mailto",
      reason: err instanceof Error ? err.message : "unknown fetch error",
    };
  }
}

/** Convenience helper for components: produces a `mailto:` URL with a
 *  pre-filled subject + body for the fallback path. */
export function buildMailtoUrl(msg: EmailMessage): string {
  const params = new URLSearchParams();
  if (msg.subject) params.set("subject", msg.subject);
  if (msg.text) params.set("body", msg.text);
  return `mailto:${msg.to}?${params.toString()}`;
}

async function isEmailIntegrationConnected(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from("user_integrations")
      .select("state")
      .eq("integration_id", "email-resend")
      .maybeSingle();
    return data?.state === "connected";
  } catch {
    // RLS / missing-table / disconnected DB — default to "not connected"
    // so we degrade to mailto: rather than swallow an error.
    return false;
  }
}
