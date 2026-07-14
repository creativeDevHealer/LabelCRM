/**
 * Dev Corrections §9.1 — Gmail send integration.
 *
 * Reuses the Google OAuth plumbing from the calendar client
 * (exchangeCodeForTokens / refreshAccessToken are scope-agnostic); only the
 * consent URL differs (gmail.send scope). Tokens live on the
 * `user_integrations` row for integration_id 'gmail', config:
 *   { access_token, refresh_token, expiry: <epoch ms>, email }
 *
 * Server-only.
 */

import { refreshAccessToken } from "@/lib/google-calendar/client";

export type GmailConfig = {
  access_token: string;
  refresh_token: string;
  expiry: number;
  email?: string;
};

const GMAIL_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "openid",
  "email",
];

export function buildGmailAuthUrl(opts: {
  redirectUri: string;
  state: string;
}): string {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new Error("GOOGLE_CLIENT_ID not configured");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GMAIL_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", opts.state);
  return url.toString();
}

/** Returns a fresh access token, refreshing (and reporting the new expiry
 *  for persistence) when the stored one is stale. */
export async function ensureGmailAccessToken(
  cfg: GmailConfig,
): Promise<{ accessToken: string; refreshed?: { access_token: string; expiry: number } }> {
  const STALE_MS = 60 * 1000;
  if (cfg.expiry - STALE_MS > Date.now()) {
    return { accessToken: cfg.access_token };
  }
  const refreshed = await refreshAccessToken(cfg.refresh_token);
  return { accessToken: refreshed.access_token, refreshed };
}

/** RFC 2822 message → base64url, per Gmail API's `raw` format. */
function buildRawMessage(opts: {
  from: string;
  to: string;
  subject: string;
  body: string;
  isHtml: boolean;
}): string {
  // RFC 2047 encode the subject so Hebrew survives transport.
  const encodedSubject = `=?UTF-8?B?${Buffer.from(opts.subject, "utf8").toString("base64")}?=`;
  const lines = [
    `From: ${opts.from}`,
    `To: ${opts.to}`,
    `Subject: ${encodedSubject}`,
    "MIME-Version: 1.0",
    `Content-Type: ${opts.isHtml ? "text/html" : "text/plain"}; charset=UTF-8`,
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(opts.body, "utf8").toString("base64"),
  ];
  return Buffer.from(lines.join("\r\n"), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function sendGmailMessage(
  accessToken: string,
  opts: {
    fromEmail: string;
    to: string;
    subject: string;
    body: string;
    isHtml: boolean;
  },
): Promise<{ ok: boolean; error?: string }> {
  try {
    const raw = buildRawMessage({
      from: opts.fromEmail,
      to: opts.to,
      subject: opts.subject,
      body: opts.body,
      isHtml: opts.isHtml,
    });
    const resp = await fetch(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ raw }),
      },
    );
    if (!resp.ok) {
      return { ok: false, error: `gmail ${resp.status}: ${await resp.text()}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
