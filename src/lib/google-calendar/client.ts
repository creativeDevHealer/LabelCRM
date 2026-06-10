/**
 * Spec 9.1 — Google Calendar OAuth + REST helpers.
 *
 * Server-only. Talks to:
 *   - https://accounts.google.com/o/oauth2/v2/auth   (consent URL)
 *   - https://oauth2.googleapis.com/token            (token exchange + refresh)
 *   - https://www.googleapis.com/calendar/v3         (events API)
 *
 * Tokens persist on the `user_integrations` row for
 * `integration_id = 'google-calendar'`:
 *   config: {
 *     access_token, refresh_token, expiry: <epoch ms>,
 *     calendar_id: "primary",
 *     last_synced_at: <iso>,
 *     sync_token?: <Google's incremental sync cursor>
 *   }
 *
 * SECURITY: refresh tokens are sensitive. RLS already scopes the
 * `user_integrations` table to the owning user; in addition we never
 * send these fields back to the client — server actions only ever
 * return derived flags ("connected", "last synced", etc).
 */

import { createClient } from "@/lib/supabase/server";

/* -------------------- OAuth helpers -------------------- */

const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
  // openid + email so we get the connected account's address back
  // (handy for UI: "מחובר ל-someone@gmail.com").
  "openid",
  "email",
];

/** Build the URL the user should be sent to for consent. State token
 *  is a one-time random — we verify it on callback to prevent CSRF
 *  on the redirect handler. */
export function buildGoogleAuthUrl(opts: {
  redirectUri: string;
  state: string;
  /** When the user already granted scopes, prompt='none' lets us
   *  silently refresh. Default 'consent' forces the consent screen
   *  (needed to receive a refresh_token on first connect). */
  prompt?: "consent" | "none";
}): string {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw new Error("GOOGLE_CLIENT_ID not configured");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPES.join(" "));
  // access_type=offline tells Google to return a refresh_token so
  // we can re-mint access tokens without re-prompting the user.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("prompt", opts.prompt ?? "consent");
  url.searchParams.set("state", opts.state);
  return url.toString();
}

/** Exchange the one-time `code` for tokens. Called from the OAuth
 *  redirect handler. */
export async function exchangeCodeForTokens(opts: {
  code: string;
  redirectUri: string;
}): Promise<{
  access_token: string;
  refresh_token: string;
  expiry: number;
  email?: string;
}> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Missing GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET");
  }
  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: opts.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: opts.redirectUri,
      grant_type: "authorization_code",
    }).toString(),
  });
  if (!resp.ok) {
    throw new Error(`Google token exchange failed: ${resp.status} ${await resp.text()}`);
  }
  const json = (await resp.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    id_token?: string;
  };
  // Pull the email out of the id_token without verifying the
  // signature — we trust Google's TLS, the email is for UI display
  // only, never for auth decisions.
  const email = json.id_token
    ? parseEmailFromIdToken(json.id_token)
    : undefined;
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token ?? "",
    expiry: Date.now() + json.expires_in * 1000,
    email,
  };
}

/** Refresh the access token using the stored refresh token. */
export async function refreshAccessToken(refreshToken: string): Promise<{
  access_token: string;
  expiry: number;
}> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Missing GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET");
  }
  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "refresh_token",
    }).toString(),
  });
  if (!resp.ok) {
    throw new Error(`Google token refresh failed: ${resp.status} ${await resp.text()}`);
  }
  const json = (await resp.json()) as {
    access_token: string;
    expires_in: number;
  };
  return {
    access_token: json.access_token,
    expiry: Date.now() + json.expires_in * 1000,
  };
}

/* -------------------- Token storage -------------------- */

export type GoogleCalendarConfig = {
  access_token: string;
  refresh_token: string;
  expiry: number;
  calendar_id: string;
  email?: string;
  last_synced_at?: string;
  sync_token?: string;
};

/** Read the persisted config for the current user. Returns null when
 *  not connected (no row, or row in non-connected state). */
export async function getGoogleCalendarConfig(): Promise<GoogleCalendarConfig | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("user_integrations")
    .select("state, config")
    .eq("integration_id", "google-calendar")
    .maybeSingle();
  if (!data || data.state !== "connected") return null;
  const cfg = data.config as Partial<GoogleCalendarConfig> | null;
  if (!cfg?.access_token || !cfg?.refresh_token) return null;
  return cfg as GoogleCalendarConfig;
}

/** Persist a freshly-issued / refreshed token bundle. */
export async function saveGoogleCalendarConfig(
  cfg: GoogleCalendarConfig,
): Promise<void> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) throw new Error("Not signed in");
  await supabase.from("user_integrations").upsert(
    {
      workspace_user_id: userId,
      integration_id: "google-calendar",
      state: "connected",
      config: cfg,
      connected_at: new Date().toISOString(),
    },
    { onConflict: "workspace_user_id,integration_id" },
  );
}

/** Disconnect — keep the row but flip state + clear tokens. We don't
 *  delete because the row's `connected_at` is useful audit data. */
export async function disconnectGoogleCalendar(): Promise<void> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return;
  await supabase
    .from("user_integrations")
    .update({ state: "disconnected", config: {} })
    .eq("workspace_user_id", userId)
    .eq("integration_id", "google-calendar");
}

/* -------------------- Calendar API wrappers -------------------- */

/** Returns a valid access token, refreshing it if needed. */
async function getValidAccessToken(): Promise<string> {
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) throw new Error("Google Calendar not connected");
  // 30-second buffer to avoid using a token that expires mid-request.
  if (cfg.expiry > Date.now() + 30_000) return cfg.access_token;
  const fresh = await refreshAccessToken(cfg.refresh_token);
  await saveGoogleCalendarConfig({
    ...cfg,
    access_token: fresh.access_token,
    expiry: fresh.expiry,
  });
  return fresh.access_token;
}

export type GoogleEvent = {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  status?: string;
};

/** List events from the user's primary calendar. Uses Google's
 *  `syncToken` when available for incremental sync; falls back to a
 *  full `timeMin` window pull on first run / 410 invalid-sync-token. */
export async function listGoogleEvents(opts: {
  calendarId?: string;
  syncToken?: string;
  timeMin?: string;
  maxResults?: number;
}): Promise<{ events: GoogleEvent[]; nextSyncToken?: string }> {
  const token = await getValidAccessToken();
  const calendarId = opts.calendarId ?? "primary";
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
  );
  if (opts.syncToken) {
    url.searchParams.set("syncToken", opts.syncToken);
  } else {
    url.searchParams.set(
      "timeMin",
      opts.timeMin ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    );
    url.searchParams.set("singleEvents", "true");
    url.searchParams.set("orderBy", "startTime");
  }
  url.searchParams.set("maxResults", String(opts.maxResults ?? 250));

  const resp = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status === 410) {
    // Sync token expired — caller should retry without one.
    return { events: [] };
  }
  if (!resp.ok) {
    throw new Error(`Google events list failed: ${resp.status} ${await resp.text()}`);
  }
  const json = (await resp.json()) as {
    items: GoogleEvent[];
    nextSyncToken?: string;
  };
  return { events: json.items ?? [], nextSyncToken: json.nextSyncToken };
}

// Spec 9.1 (clarified) — sync is one-way Google → CRM. The
// `createGoogleEvent` helper was removed when the push side was
// dropped. If push is ever re-introduced, the implementation is in
// git history and the OAuth scopes already include write access.

/* -------------------- Utilities -------------------- */

function parseEmailFromIdToken(idToken: string): string | undefined {
  // id_token is a JWT: header.payload.signature
  const parts = idToken.split(".");
  if (parts.length < 2) return undefined;
  try {
    // base64url → base64 → JSON
    const padded =
      parts[1].replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (parts[1].length % 4)) % 4);
    const decoded =
      typeof Buffer !== "undefined"
        ? Buffer.from(padded, "base64").toString("utf-8")
        : atob(padded);
    const payload = JSON.parse(decoded) as { email?: string };
    return payload.email;
  } catch {
    return undefined;
  }
}
