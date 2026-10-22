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

/**
 * Deliberately granular — Google's verification review rejects apps that ask
 * for more than they demonstrably use ("Request minimum scopes"). The full
 * `.../auth/calendar` scope this used to request also grants creating and
 * deleting whole calendars and editing sharing ACLs, none of which we do.
 *
 * Mapped to the actual API calls in this file:
 *   calendar.events       → events list/insert/patch/delete + events.watch
 *   calendar.calendarlist → calendarList.list, and calendarList.patch for
 *                           pushing a calendar rename/colour back to Google
 *                           (pushCalendarMetadataToGoogle)
 *   tasks                 → task lists + tasks insert/patch/delete
 *   gmail.send            → send-only; cannot read, modify or delete mail
 */
const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendarlist",
  // Google Tasks is a separate API from Calendar. Tasks render in
  // Google Calendar's grid with the circle (○) icon — we sync them
  // into the CRM's calendar_events table flagged `is_task: true` so
  // the grid can show the same circle-icon style.
  "https://www.googleapis.com/auth/tasks",
  // Unified "Google" connection — the same grant also covers Gmail send
  // so a single connect powers email broadcasts (no separate Gmail card).
  "https://www.googleapis.com/auth/gmail.send",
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
  /** The Google account to pre-select — skips the account chooser when the
   *  browser is signed in to it. Only a hint: the user can still switch. */
  loginHint?: string;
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
  if (opts.loginHint) url.searchParams.set("login_hint", opts.loginHint);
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
  /** @deprecated kept only for backward-compat migration — new code
   *  reads from `sync_tokens[calendarId]`. On the first multi-calendar
   *  sync after upgrade we backfill this into `sync_tokens.primary`
   *  and stop writing here. */
  sync_token?: string;
  /** Per-calendar incremental sync cursors keyed by Google calendar
   *  id. Previously this was a single string for the primary only;
   *  multi-calendar sync needs a token per calendar because Google's
   *  syncToken is calendar-scoped. */
  sync_tokens?: Record<string, string>;
  /** Tombstones — Google event ids the user has explicitly deleted
   *  from the CRM side. Sync skips re-importing anything in this list
   *  when the Google-side delete failed or the row was local-only.
   *  Grows unboundedly in theory, but in practice a calendar accrues
   *  a few dozen deletes / year — well within JSONB column limits. */
  deleted_external_ids?: string[];
  /** Active push-notification channels keyed by channel id. */
  watch_channels?: Record<
    string,
    { calendarId: string; resourceId: string; expiration: number }
  >;
  /** Set by the Google push webhook — client polls and syncs when newer
   *  than `last_synced_at`. */
  sync_requested_at?: string;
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
  /** Google's event-type classifier. Known values today:
   *  "default" (regular event), "outOfOffice", "focusTime",
   *  "workingLocation", "fromGmail". Google Tasks proper come from
   *  the separate Tasks API and don't show up here, but the calendar
   *  UI sometimes surfaces them too. We pass the value through so
   *  the CRM grid can show a distinct chip style per type. */
  eventType?: string;
  /** Google Meet URL Google provisions when the event is created /
   *  patched with a `conferenceData.createRequest`. Read-only from our
   *  side — Google fills it in on the response. */
  hangoutLink?: string;
  /** Conference metadata. On WRITE we send `{ createRequest: {...} }` to
   *  ask Google to provision a Meet room; on READ Google returns the
   *  provisioned entry points (the Meet URL also mirrors to
   *  `hangoutLink`). Typed loosely — we only ever set createRequest and
   *  read `hangoutLink`. */
  conferenceData?: {
    createRequest?: {
      requestId: string;
      conferenceSolutionKey: { type: "hangoutsMeet" };
    };
    entryPoints?: { entryPointType?: string; uri?: string }[];
  };
  /** Event attendees. On WRITE we send `[{ email }]` so Google emails
   *  calendar invites; on READ Google returns each invitee's email plus
   *  their display name and RSVP status. We only read `email`/`displayName`
   *  back into the CRM's participant chips. */
  attendees?: {
    email?: string;
    displayName?: string;
    responseStatus?: string;
    organizer?: boolean;
    self?: boolean;
  }[];
};

export type GoogleCalendarListEntry = {
  id: string;
  summary: string;
  /** Friendly display name the user picked in Google's UI. Falls
   *  back to `summary` when not set. For PRIMARY calendars
   *  `summary` is the user's email address ("you@gmail.com"); the
   *  human-readable name ("lori Yoshida") lives only in
   *  `summaryOverride`. Always prefer this when rendering. */
  summaryOverride?: string;
  primary?: boolean;
  /** False when the user un-ticked this calendar in Google's UI.
   *  Treat it the same as "do not sync" — the user explicitly opted
   *  out of seeing those events anywhere. */
  selected?: boolean;
  /** `owner`, `writer`, `reader`, or `freeBusyReader`. The last one
   *  gives only busy/free blocks (no event details) so we skip it. */
  accessRole?: string;
  backgroundColor?: string;
};

/** Enumerate every calendar the connected user can see — their primary
 *  plus secondary calendars they own and any calendars shared with
 *  them. Used by the sync action to fan out and pull events from each
 *  one, not just the primary (spec follow-up — see commit message). */
export async function listGoogleCalendarList(): Promise<GoogleCalendarListEntry[]> {
  const token = await getValidAccessToken();
  const url = new URL(
    "https://www.googleapis.com/calendar/v3/users/me/calendarList",
  );
  url.searchParams.set("minAccessRole", "reader");
  url.searchParams.set("maxResults", "250");
  const resp = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(
      `Google calendarList failed: ${resp.status} ${await resp.text()}`,
    );
  }
  const json = (await resp.json()) as { items?: GoogleCalendarListEntry[] };
  return json.items ?? [];
}

/** List events from one of the user's calendars. Uses Google's
 *  `syncToken` when available for incremental sync; falls back to a
 *  full `timeMin` window pull on first run / 410 invalid-sync-token.
 *
 *  Returns `syncTokenInvalid: true` when Google rejects the token
 *  (HTTP 410). Caller should drop the stored token and re-call this
 *  function without one to fall back to a full pull. Previously this
 *  case silently returned `{ events: [] }`, which meant every
 *  delete-in-Google was invisible to the CRM. */
export async function listGoogleEvents(opts: {
  calendarId?: string;
  syncToken?: string;
  timeMin?: string;
  maxResults?: number;
}): Promise<{
  events: GoogleEvent[];
  nextSyncToken?: string;
  syncTokenInvalid?: boolean;
}> {
  const token = await getValidAccessToken();
  const calendarId = opts.calendarId ?? "primary";
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
  );
  // `singleEvents=true` MUST be passed on every request (both initial
  // and incremental) — otherwise a syncToken issued under
  // `singleEvents=true` is rejected with HTTP 410. That rejection used
  // to silently drop deletions on the floor (no deletion events
  // returned → CRM never noticed the user deleted in Google).
  url.searchParams.set("singleEvents", "true");
  if (opts.syncToken) {
    url.searchParams.set("syncToken", opts.syncToken);
  } else {
    url.searchParams.set(
      "timeMin",
      opts.timeMin ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    );
    url.searchParams.set("orderBy", "startTime");
  }
  url.searchParams.set("maxResults", String(opts.maxResults ?? 250));

  const resp = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status === 410) {
    // Sync token expired or its parameters drifted — caller is
    // responsible for re-calling without one for a full re-pull.
    return { events: [], syncTokenInvalid: true };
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

/* -------------------- Google Tasks API -------------------- */

export type GoogleTaskList = {
  id: string;
  title: string;
};

export type GoogleTask = {
  id: string;
  title?: string;
  notes?: string;
  /** RFC3339 datetime — Tasks API only stores DATE precision but
   *  formats it as the full ISO string with `T00:00:00.000Z`. We
   *  treat the date portion as authoritative and ignore the time
   *  (Google's UI does the same — tasks always render as all-day). */
  due?: string;
  status?: "needsAction" | "completed";
  /** When the task was marked completed. Null on open tasks. Used
   *  to hide / strike completed tasks if we ever want to. */
  completed?: string | null;
  deleted?: boolean;
  hidden?: boolean;
};

/** Enumerate every task list the connected user can read — Google
 *  Tasks groups tasks into lists like "My Tasks", "Work", etc.
 *  Returns at minimum the default list. */
export async function listGoogleTaskLists(): Promise<GoogleTaskList[]> {
  const token = await getValidAccessToken();
  const resp = await fetch(
    "https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=100",
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!resp.ok) {
    // 403 = scope not granted yet — caller treats as "no tasks".
    if (resp.status === 403 || resp.status === 401) return [];
    throw new Error(
      `Google taskLists failed: ${resp.status} ${await resp.text()}`,
    );
  }
  const json = (await resp.json()) as { items?: GoogleTaskList[] };
  return json.items ?? [];
}

/** List tasks in a given task list. Includes completed + hidden by
 *  default so we can mirror Google's own "show completed" toggle
 *  decisions later — caller filters out completed if it wants. */
export async function listGoogleTasks(
  taskListId: string,
): Promise<GoogleTask[]> {
  const token = await getValidAccessToken();
  const url = new URL(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      taskListId,
    )}/tasks`,
  );
  url.searchParams.set("showCompleted", "true");
  // Completed tasks are often `hidden: true` in the Tasks API — without
  // this flag they never arrive and we can't purge them from the CRM.
  url.searchParams.set("showHidden", "true");
  url.searchParams.set("showDeleted", "false");
  url.searchParams.set("maxResults", "100");
  const all: GoogleTask[] = [];
  let pageToken: string | undefined;
  do {
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    else url.searchParams.delete("pageToken");
    const resp = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      if (resp.status === 403 || resp.status === 401) return [];
      throw new Error(
        `Google tasks list failed: ${resp.status} ${await resp.text()}`,
      );
    }
    const json = (await resp.json()) as {
      items?: GoogleTask[];
      nextPageToken?: string;
    };
    all.push(...(json.items ?? []));
    pageToken = json.nextPageToken;
  } while (pageToken);
  return all;
}

/* -------------------- Calendar + Tasks write API -------------------- */

export async function insertGoogleCalendarEvent(opts: {
  calendarId: string;
  body: Omit<GoogleEvent, "id">;
  /** Pass 1 when the body carries a `conferenceData.createRequest` so
   *  Google actually provisions the Meet room. Omitting it makes Google
   *  silently ignore the conference request. */
  conferenceDataVersion?: number;
  /** "all" makes Google email calendar invites to attendees; "none"
   *  (default) suppresses invite emails. */
  sendUpdates?: "all" | "externalOnly" | "none";
}): Promise<GoogleEvent> {
  const token = await getValidAccessToken();
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      opts.calendarId,
    )}/events`,
  );
  if (opts.conferenceDataVersion !== undefined) {
    url.searchParams.set(
      "conferenceDataVersion",
      String(opts.conferenceDataVersion),
    );
  }
  if (opts.sendUpdates) {
    url.searchParams.set("sendUpdates", opts.sendUpdates);
  }
  const resp = await fetch(
    url.toString(),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(opts.body),
    },
  );
  if (!resp.ok) {
    throw new Error(
      `Google event insert failed: ${resp.status} ${await resp.text()}`,
    );
  }
  return (await resp.json()) as GoogleEvent;
}

export async function patchGoogleCalendarEvent(opts: {
  calendarId: string;
  eventId: string;
  body: Partial<GoogleEvent>;
  /** Pass 1 when adding a Meet room to an existing event via a
   *  `conferenceData.createRequest` in the patch body. */
  conferenceDataVersion?: number;
  /** "all" makes Google email updated invites to attendees. */
  sendUpdates?: "all" | "externalOnly" | "none";
}): Promise<GoogleEvent> {
  const token = await getValidAccessToken();
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      opts.calendarId,
    )}/events/${encodeURIComponent(opts.eventId)}`,
  );
  if (opts.conferenceDataVersion !== undefined) {
    url.searchParams.set(
      "conferenceDataVersion",
      String(opts.conferenceDataVersion),
    );
  }
  if (opts.sendUpdates) {
    url.searchParams.set("sendUpdates", opts.sendUpdates);
  }
  const resp = await fetch(
    url.toString(),
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(opts.body),
    },
  );
  if (!resp.ok) {
    throw new Error(
      `Google event patch failed: ${resp.status} ${await resp.text()}`,
    );
  }
  return (await resp.json()) as GoogleEvent;
}

export async function deleteGoogleCalendarEvent(opts: {
  calendarId: string;
  eventId: string;
}): Promise<void> {
  const token = await getValidAccessToken();
  const resp = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      opts.calendarId,
    )}/events/${encodeURIComponent(opts.eventId)}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
  );
  if (!resp.ok && resp.status !== 404 && resp.status !== 410) {
    throw new Error(
      `Google event delete failed: ${resp.status} ${await resp.text()}`,
    );
  }
}

/** Move an event to another Google calendar (keeps the event id). */
export async function moveGoogleCalendarEvent(opts: {
  calendarId: string;
  eventId: string;
  destination: string;
}): Promise<GoogleEvent> {
  const token = await getValidAccessToken();
  const url = new URL(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      opts.calendarId,
    )}/events/${encodeURIComponent(opts.eventId)}/move`,
  );
  url.searchParams.set("destination", opts.destination);
  const resp = await fetch(url.toString(), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(
      `Google event move failed: ${resp.status} ${await resp.text()}`,
    );
  }
  return (await resp.json()) as GoogleEvent;
}

export async function patchGoogleCalendarListEntry(opts: {
  calendarId: string;
  summaryOverride?: string;
  backgroundColor?: string;
}): Promise<void> {
  const token = await getValidAccessToken();
  const body: Record<string, string> = {};
  if (opts.summaryOverride !== undefined) {
    body.summaryOverride = opts.summaryOverride;
  }
  if (opts.backgroundColor !== undefined) {
    body.backgroundColor = opts.backgroundColor;
  }
  if (Object.keys(body).length === 0) return;
  const resp = await fetch(
    `https://www.googleapis.com/calendar/v3/users/me/calendarList/${encodeURIComponent(
      opts.calendarId,
    )}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  if (!resp.ok) {
    throw new Error(
      `Google calendarList patch failed: ${resp.status} ${await resp.text()}`,
    );
  }
}

export async function insertGoogleTask(opts: {
  taskListId: string;
  title: string;
  notes?: string;
  due?: string;
}): Promise<GoogleTask> {
  const token = await getValidAccessToken();
  const resp = await fetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      opts.taskListId,
    )}/tasks`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title: opts.title,
        notes: opts.notes ?? "",
        due: opts.due,
      }),
    },
  );
  if (!resp.ok) {
    throw new Error(
      `Google task insert failed: ${resp.status} ${await resp.text()}`,
    );
  }
  return (await resp.json()) as GoogleTask;
}

export async function patchGoogleTask(opts: {
  taskListId: string;
  taskId: string;
  title?: string;
  notes?: string;
  due?: string;
  status?: "needsAction" | "completed";
}): Promise<GoogleTask> {
  const token = await getValidAccessToken();
  const body: Record<string, string> = {};
  if (opts.title !== undefined) body.title = opts.title;
  if (opts.notes !== undefined) body.notes = opts.notes;
  if (opts.due !== undefined) body.due = opts.due;
  if (opts.status !== undefined) body.status = opts.status;
  const resp = await fetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      opts.taskListId,
    )}/tasks/${encodeURIComponent(opts.taskId)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  if (!resp.ok) {
    throw new Error(
      `Google task patch failed: ${resp.status} ${await resp.text()}`,
    );
  }
  return (await resp.json()) as GoogleTask;
}

export async function deleteGoogleTask(opts: {
  taskListId: string;
  taskId: string;
}): Promise<void> {
  const token = await getValidAccessToken();
  const resp = await fetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
      opts.taskListId,
    )}/tasks/${encodeURIComponent(opts.taskId)}`,
    { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
  );
  if (!resp.ok && resp.status !== 404) {
    throw new Error(
      `Google task delete failed: ${resp.status} ${await resp.text()}`,
    );
  }
}

/** Register a push-notification channel for calendar changes. */
export async function watchGoogleCalendarEvents(opts: {
  calendarId: string;
  channelId: string;
  webhookUrl: string;
  token?: string;
}): Promise<{ resourceId: string; expiration: string }> {
  const accessToken = await getValidAccessToken();
  const resp = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      opts.calendarId,
    )}/events/watch`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: opts.channelId,
        type: "web_hook",
        address: opts.webhookUrl,
        token: opts.token,
      }),
    },
  );
  if (!resp.ok) {
    throw new Error(
      `Google events watch failed: ${resp.status} ${await resp.text()}`,
    );
  }
  const json = (await resp.json()) as {
    resourceId: string;
    expiration: string;
  };
  return json;
}

/** Stop a push-notification channel. Takes the access token explicitly
 *  because it runs during disconnect, after the stored config is gone. */
export async function stopGoogleWatchChannel(opts: {
  accessToken: string;
  channelId: string;
  resourceId: string;
}): Promise<void> {
  const resp = await fetch("https://www.googleapis.com/calendar/v3/channels/stop", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ id: opts.channelId, resourceId: opts.resourceId }),
  });
  // 404 = the channel already expired, which is the outcome we wanted.
  if (!resp.ok && resp.status !== 404) {
    throw new Error(`Google channel stop failed: ${resp.status}`);
  }
}

/**
 * Revoke Label's grant at Google. Revoking the refresh token ends the whole
 * grant — calendar, tasks and gmail.send alike — so the account stops listing
 * Label under its third-party access, as if it had never been connected.
 */
export async function revokeGoogleToken(token: string): Promise<void> {
  const resp = await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
  });
  // 400 invalid_token = already revoked or expired: nothing left to revoke.
  if (!resp.ok && resp.status !== 400) {
    throw new Error(`Google token revoke failed: ${resp.status}`);
  }
}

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
