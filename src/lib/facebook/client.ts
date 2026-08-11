/**
 * Facebook Lead Forms — OAuth + Graph API helpers.
 *
 * Server-only. Talks to:
 *   - https://www.facebook.com/{v}/dialog/oauth          (consent URL)
 *   - https://graph.facebook.com/{v}/oauth/access_token  (token exchange)
 *   - https://graph.facebook.com/{v}/me/accounts         (user's pages)
 *   - https://graph.facebook.com/{v}/{page}/subscribed_apps (webhook sub)
 *   - https://graph.facebook.com/{v}/{leadgen-id}        (fetch lead)
 *  where {v} is GRAPH_VERSION below.
 *
 * Token storage piggybacks on the existing `user_integrations` row
 * for `integration_id = 'facebook-lead-forms'`:
 *   config: {
 *     user_access_token,         // long-lived user token (~60 days)
 *     user_id,                   // FB user id
 *     user_name,                 // FB user name (for UI display)
 *     expires_at,                // ISO timestamp
 *     scopes,                    // string[] of granted scopes
 *   }
 *
 * Per-page access tokens are stored in `facebook_pages` (a real table),
 * not in `user_integrations.config`, because pages are 1:N and each has
 * its own token with different permissions.
 *
 * SECURITY: tokens are sensitive. RLS scopes `user_integrations` and
 * `facebook_pages` to the owning user; we never round-trip tokens to
 * the client — server actions only ever return derived flags.
 */

import { createClient } from "@/lib/supabase/server";

// Meta expires each Graph version ~2 years after release; calls to an expired
// version are silently served by the oldest live one, so pin an explicitly
// supported version and bump it deliberately. v18.0 (the previous value here)
// expired 2026-01-26. v25.0 is supported until 2028-07-29.
const GRAPH_VERSION = "v25.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;

/**
 * Exactly the permissions the lead-ads flow uses — nothing more. Meta's review
 * rejects over-broad scope lists, and any scope the app can't grant makes the
 * whole login dialog fail with "Invalid Scopes":
 *
 *   pages_show_list       → GET /me/accounts (list the user's pages)
 *   pages_manage_metadata → POST /{page}/subscribed_apps (leadgen webhook sub)
 *   pages_read_engagement → read page details behind the page token
 *   leads_retrieval       → GET /{leadgen-id} (fetch the submitted lead)
 *   pages_manage_ads      → GET /{page}/leadgen_forms (list a page's forms)
 *   business_management   → so GET /me/accounts includes Pages owned by a
 *                           Business Portfolio (omitted without it since v18)
 *
 * `email` was requested but never used — getFacebookUserProfile only reads
 * `id,name` — so it is not asked for. `public_profile` is granted implicitly
 * by Facebook Login and does not need to be listed.
 */
const SCOPES = [
  "pages_show_list",
  "pages_manage_metadata",
  "pages_read_engagement",
  "leads_retrieval",
  // Required by GET /{page-id}/leadgen_forms — without it listing a page's
  // lead forms fails with "(#200) Requires pages_manage_ads permission to
  // manage the object", even though leads_retrieval is granted. Meta treats
  // the forms themselves as ad objects.
  "pages_manage_ads",
  // Required since Graph v18: GET /me/accounts silently OMITS any Page owned
  // by a Business Portfolio unless this is granted. Without it an agency sees
  // only their personal ("Other assets") Pages — every Page inside a portfolio
  // is filtered out with no error, which reads as "the connect flow lost my
  // pages". Not optional for business customers.
  "business_management",
];

/* -------------------- OAuth helpers -------------------- */

/**
 * Build the consent URL.
 *
 * Two flavours, because Meta has two login products:
 *
 *  - **Facebook Login** (consumer apps) takes a `scope` list directly.
 *  - **Facebook Login for Business** (what a *Business*-type app must use)
 *    takes a `config_id` instead. The permissions live in the configuration
 *    you create under App Dashboard → Facebook Login for Business →
 *    Configurations, and passing business permissions as raw `scope` values
 *    is rejected with "Invalid Scopes: ..." even when those permissions are
 *    approved on the app.
 *
 * Set FB_LOGIN_CONFIG_ID to use the Business flow. Left unset, we fall back to
 * the classic scope list so nothing changes for a consumer-type app.
 */
export function buildFacebookAuthUrl(opts: {
  redirectUri: string;
  state: string;
}): string {
  const appId = process.env.FB_APP_ID;
  if (!appId) throw new Error("FB_APP_ID not configured");
  const configId = process.env.FB_LOGIN_CONFIG_ID?.trim();

  const url = new URL(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", opts.redirectUri);
  url.searchParams.set("response_type", "code");
  if (configId) {
    // Business flow — permissions come from the configuration, and sending
    // `scope` alongside it is what triggers the "Invalid Scopes" dialog.
    url.searchParams.set("config_id", configId);
  } else {
    url.searchParams.set("scope", SCOPES.join(","));
  }
  url.searchParams.set("state", opts.state);
  return url.toString();
}

/** Exchange the one-time code for a short-lived user access token,
 *  then immediately exchange THAT for a long-lived (~60 day) token. */
export async function exchangeCodeForLongLivedToken(opts: {
  code: string;
  redirectUri: string;
}): Promise<{ access_token: string; expires_at: string }> {
  const appId = process.env.FB_APP_ID;
  const appSecret = process.env.FB_APP_SECRET;
  if (!appId || !appSecret) {
    throw new Error("Missing FB_APP_ID/FB_APP_SECRET");
  }

  // Step 1 — code → short-lived token.
  const shortUrl = new URL(`${GRAPH}/oauth/access_token`);
  shortUrl.searchParams.set("client_id", appId);
  shortUrl.searchParams.set("client_secret", appSecret);
  shortUrl.searchParams.set("redirect_uri", opts.redirectUri);
  shortUrl.searchParams.set("code", opts.code);
  const shortResp = await fetch(shortUrl.toString());
  if (!shortResp.ok) {
    throw new Error(
      `FB short-lived exchange failed: ${shortResp.status} ${await shortResp.text()}`,
    );
  }
  const shortJson = (await shortResp.json()) as {
    access_token: string;
    token_type: string;
    expires_in?: number;
  };

  // Step 2 — short-lived → long-lived (~60 days).
  return refreshLongLivedUserToken(shortJson.access_token);
}

/**
 * Exchange a currently-valid user token (short- OR long-lived) for a
 * fresh long-lived (~60 day) token via `fb_exchange_token`. Used at the
 * tail of the OAuth code exchange AND by `refreshFacebookTokenIfNeeded`
 * to extend a token before it lapses.
 */
export async function refreshLongLivedUserToken(
  userToken: string,
): Promise<{ access_token: string; expires_at: string }> {
  const appId = process.env.FB_APP_ID;
  const appSecret = process.env.FB_APP_SECRET;
  if (!appId || !appSecret) {
    throw new Error("Missing FB_APP_ID/FB_APP_SECRET");
  }
  const longUrl = new URL(`${GRAPH}/oauth/access_token`);
  longUrl.searchParams.set("grant_type", "fb_exchange_token");
  longUrl.searchParams.set("client_id", appId);
  longUrl.searchParams.set("client_secret", appSecret);
  longUrl.searchParams.set("fb_exchange_token", userToken);
  const longResp = await fetch(longUrl.toString());
  if (!longResp.ok) {
    throw new Error(
      `FB long-lived exchange failed: ${longResp.status} ${await longResp.text()}`,
    );
  }
  const longJson = (await longResp.json()) as {
    access_token: string;
    token_type: string;
    expires_in?: number;
  };

  const expiresInSec = longJson.expires_in ?? 60 * 24 * 60 * 60; // default 60d
  return {
    access_token: longJson.access_token,
    expires_at: new Date(Date.now() + expiresInSec * 1000).toISOString(),
  };
}

export async function getFacebookUserProfile(
  userToken: string,
): Promise<{ id: string; name: string }> {
  const url = new URL(`${GRAPH}/me`);
  url.searchParams.set("fields", "id,name");
  url.searchParams.set("access_token", userToken);
  const resp = await fetch(url.toString());
  if (!resp.ok) {
    throw new Error(`FB /me failed: ${resp.status} ${await resp.text()}`);
  }
  return (await resp.json()) as { id: string; name: string };
}

/** Return the permissions the user actually granted (status === 'granted').
 *  The token-exchange responses don't echo the scope list, so we query it
 *  explicitly to persist an accurate record of what was authorized. */
export async function getGrantedScopes(userToken: string): Promise<string[]> {
  const url = new URL(`${GRAPH}/me/permissions`);
  url.searchParams.set("access_token", userToken);
  const resp = await fetch(url.toString());
  if (!resp.ok) return [];
  const json = (await resp.json()) as {
    data?: { permission: string; status: string }[];
  };
  return (json.data ?? [])
    .filter((p) => p.status === "granted")
    .map((p) => p.permission);
}

/* -------------------- Token storage on user_integrations -------------------- */

export type FacebookConfig = {
  user_access_token: string;
  user_id: string;
  user_name: string;
  expires_at: string;
  scopes: string[];
};

export async function getFacebookConfig(): Promise<FacebookConfig | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("user_integrations")
    .select("state, config")
    .eq("integration_id", "facebook-lead-forms")
    .maybeSingle();
  if (!data || data.state !== "connected") return null;
  const cfg = data.config as Partial<FacebookConfig> | null;
  if (!cfg?.user_access_token) return null;
  return cfg as FacebookConfig;
}

export async function saveFacebookConfig(cfg: FacebookConfig): Promise<void> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) throw new Error("Not signed in");
  await supabase.from("user_integrations").upsert(
    {
      workspace_user_id: userId,
      integration_id: "facebook-lead-forms",
      state: "connected",
      config: cfg,
      connected_at: new Date().toISOString(),
    },
    { onConflict: "workspace_user_id,integration_id" },
  );
}

export async function disconnectFacebook(): Promise<void> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return;
  await supabase
    .from("user_integrations")
    .update({ state: "disconnected", config: {} })
    .eq("workspace_user_id", userId)
    .eq("integration_id", "facebook-lead-forms");
  // Also drop the persisted pages so a future re-connect starts clean.
  await supabase
    .from("facebook_pages")
    .delete()
    .eq("workspace_user_id", userId);
}

/** Refresh the long-lived token when it has <= 7 days of life left. */
const REFRESH_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Lazy token refresh — called whenever the integration status is read.
 * FB long-lived user tokens last ~60 days; without renewal the whole
 * integration silently stops. When the current token is within the
 * refresh window (but not yet expired) we exchange it for a fresh
 * ~60-day token, persist it, and re-sync page tokens (preserving each
 * page's `is_subscribed`). Returns `expired: true` when the token has
 * already lapsed (a refresh is impossible — the user must re-authorize).
 */
export async function refreshFacebookTokenIfNeeded(): Promise<{
  refreshed: boolean;
  expired: boolean;
}> {
  const cfg = await getFacebookConfig();
  if (!cfg) return { refreshed: false, expired: false };

  const expiresMs = Date.parse(cfg.expires_at);
  if (Number.isNaN(expiresMs)) return { refreshed: false, expired: false };
  const now = Date.now();

  // Already expired — `fb_exchange_token` won't work; needs reconnect.
  if (expiresMs <= now) return { refreshed: false, expired: true };
  // Still comfortably valid — nothing to do.
  if (expiresMs - now > REFRESH_THRESHOLD_MS) {
    return { refreshed: false, expired: false };
  }

  try {
    const tokens = await refreshLongLivedUserToken(cfg.user_access_token);
    const scopes = await getGrantedScopes(tokens.access_token).catch(
      () => cfg.scopes,
    );
    await saveFacebookConfig({
      user_access_token: tokens.access_token,
      user_id: cfg.user_id,
      user_name: cfg.user_name,
      expires_at: tokens.expires_at,
      scopes,
    });

    // Page tokens derive from the user token — re-list and update them
    // so subscriptions keep working, preserving each page's toggle.
    const pages = await listUserPages(tokens.access_token);
    if (pages.length > 0) {
      const supabase = await createClient();
      const { data: claims } = await supabase.auth.getClaims();
      const userId = claims?.claims?.sub;
      if (userId) {
        const { data: existing } = await supabase
          .from("facebook_pages")
          .select("page_id, is_subscribed, team_id")
          .eq("workspace_user_id", userId);
        const prevMap = new Map(
          (existing ?? []).map((r) => [
            r.page_id as string,
            {
              isSubscribed: r.is_subscribed as boolean,
              teamId: (r.team_id as string | null) ?? null,
            },
          ]),
        );
        // Only touch pages we already track. A page first seen during a
        // lazy refresh has no team to inherit, and this path has no user
        // team context to fall back on — leave it to the connect/sync
        // flows (which do) rather than writing a null team_id that would
        // later misfile its leads.
        const known = pages.filter((p) => prevMap.has(p.id));
        if (known.length > 0) {
          await supabase.from("facebook_pages").upsert(
            known.map((p) => {
              const prev = prevMap.get(p.id)!;
              return {
                workspace_user_id: userId,
                team_id: prev.teamId,
                page_id: p.id,
                page_name: p.name,
                page_access_token: p.access_token,
                is_subscribed: prev.isSubscribed,
              };
            }),
            { onConflict: "workspace_user_id,page_id" },
          );
        }
      }
    }
    return { refreshed: true, expired: false };
  } catch {
    // Refresh failed but the token isn't dead yet — leave it and let the
    // next status read retry. Non-fatal.
    return { refreshed: false, expired: false };
  }
}

/* -------------------- Graph API wrappers -------------------- */

export type FacebookPage = {
  id: string;
  name: string;
  access_token: string;       // long-lived page token
  category?: string;
  tasks?: string[];
};

export async function listUserPages(
  userToken: string,
): Promise<FacebookPage[]> {
  // /me/accounts paginates; in practice clients have <50 pages — we
  // grab one big page, paginating only if there's a `next`.
  const all: FacebookPage[] = [];
  let url: string | null = `${GRAPH}/me/accounts?limit=100&fields=id,name,access_token,category,tasks&access_token=${encodeURIComponent(userToken)}`;
  while (url) {
    const resp: Response = await fetch(url);
    if (!resp.ok) {
      throw new Error(
        `FB /me/accounts failed: ${resp.status} ${await resp.text()}`,
      );
    }
    const json = (await resp.json()) as {
      data: FacebookPage[];
      paging?: { next?: string };
    };
    all.push(...(json.data ?? []));
    url = json.paging?.next ?? null;
  }
  return all;
}

/** Subscribe a page to the leadgen webhook field. Uses the PAGE
 *  access token (NOT the user token). */
export async function subscribePageToLeadgen(opts: {
  pageId: string;
  pageAccessToken: string;
}): Promise<void> {
  const url = new URL(`${GRAPH}/${opts.pageId}/subscribed_apps`);
  const body = new URLSearchParams({
    subscribed_fields: "leadgen",
    access_token: opts.pageAccessToken,
  });
  const resp = await fetch(url.toString(), { method: "POST", body });
  if (!resp.ok) {
    throw new Error(
      `Subscribe leadgen failed for ${opts.pageId}: ${resp.status} ${await resp.text()}`,
    );
  }
}

export async function unsubscribePageFromLeadgen(opts: {
  pageId: string;
  pageAccessToken: string;
}): Promise<void> {
  const url = new URL(`${GRAPH}/${opts.pageId}/subscribed_apps`);
  url.searchParams.set("access_token", opts.pageAccessToken);
  const resp = await fetch(url.toString(), { method: "DELETE" });
  if (!resp.ok) {
    // Treat "already unsubscribed" as success — Meta returns 400 with
    // a specific error code in that case.
    const text = await resp.text();
    if (!text.includes("already")) {
      throw new Error(`Unsubscribe leadgen failed: ${resp.status} ${text}`);
    }
  }
}

/* -------------------- App-level webhook subscription -------------------- */

/** App access token = `{app-id}|{app-secret}`. Valid for app-owned Graph
 *  endpoints such as `/{app-id}/subscriptions`. Server-only — never send
 *  it to the client. */
function getAppAccessToken(): string {
  const appId = process.env.FB_APP_ID;
  const appSecret = process.env.FB_APP_SECRET;
  if (!appId || !appSecret) {
    throw new Error("Missing FB_APP_ID/FB_APP_SECRET");
  }
  return `${appId}|${appSecret}`;
}

export type LeadgenWebhookStatus = {
  /** true when the app has a `page` object subscription at all. */
  configured: boolean;
  callbackUrl?: string;
  fields: string[];
  /** true when the `page` subscription is active AND includes `leadgen`. */
  leadgenActive: boolean;
  /** false when FB_WEBHOOK_VERIFY_TOKEN / app credentials are missing, so
   *  the UI can tell the difference between "not set up" and "can't set
   *  up because env is incomplete". */
  envReady: boolean;
};

/** Register (or update) the app-level `page` webhook subscription so Meta
 *  delivers leadgen notifications to our receiver. This automates the step
 *  that otherwise must be done by hand in the Meta App Dashboard
 *  ("Webhooks → Page → callback URL + verify token → subscribe to
 *  leadgen"). Uses the app access token + our own verify token. */
export async function registerLeadgenWebhook(opts: {
  callbackUrl: string;
}): Promise<void> {
  const appId = process.env.FB_APP_ID;
  const verifyToken = process.env.FB_WEBHOOK_VERIFY_TOKEN;
  if (!appId) throw new Error("Missing FB_APP_ID");
  if (!verifyToken) throw new Error("Missing FB_WEBHOOK_VERIFY_TOKEN");
  const url = new URL(`${GRAPH}/${appId}/subscriptions`);
  const body = new URLSearchParams({
    object: "page",
    callback_url: opts.callbackUrl,
    fields: "leadgen",
    verify_token: verifyToken,
    include_values: "true",
    access_token: getAppAccessToken(),
  });
  const resp = await fetch(url.toString(), { method: "POST", body });
  if (!resp.ok) {
    throw new Error(
      `Register leadgen webhook failed: ${resp.status} ${await resp.text()}`,
    );
  }
}

/** Read the app's current webhook subscriptions to report whether the
 *  `page` / `leadgen` subscription is live. Never throws — returns a
 *  "not configured" status on any error so the UI stays resilient. */
export async function getLeadgenWebhookStatus(): Promise<LeadgenWebhookStatus> {
  const appId = process.env.FB_APP_ID;
  const appSecret = process.env.FB_APP_SECRET;
  const verifyToken = process.env.FB_WEBHOOK_VERIFY_TOKEN;
  const envReady = Boolean(appId && appSecret && verifyToken);
  if (!appId || !appSecret) {
    return { configured: false, fields: [], leadgenActive: false, envReady };
  }
  try {
    const url = new URL(`${GRAPH}/${appId}/subscriptions`);
    url.searchParams.set("access_token", getAppAccessToken());
    const resp = await fetch(url.toString());
    if (!resp.ok) {
      return { configured: false, fields: [], leadgenActive: false, envReady };
    }
    const json = (await resp.json()) as {
      data?: {
        object?: string;
        callback_url?: string;
        active?: boolean;
        fields?: ({ name?: string } | string)[];
      }[];
    };
    const pageSub = (json.data ?? []).find((s) => s.object === "page");
    if (!pageSub) {
      return { configured: false, fields: [], leadgenActive: false, envReady };
    }
    const fields = (pageSub.fields ?? []).map((f) =>
      typeof f === "string" ? f : (f.name ?? ""),
    );
    return {
      configured: true,
      callbackUrl: pageSub.callback_url,
      fields,
      leadgenActive: fields.includes("leadgen") && pageSub.active !== false,
      envReady,
    };
  } catch {
    return { configured: false, fields: [], leadgenActive: false, envReady };
  }
}

/* -------------------- Lead retrieval -------------------- */

export type FacebookLeadField = {
  name: string;
  values: string[];
};

export type FacebookLead = {
  id: string;
  created_time: string;
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  form_id?: string;
  /** True for a lead form filled from an organic post rather than an ad.
   *  Distinguishes "no campaign because it was organic" from "no campaign
   *  because Graph withheld it" when building the contact's UTM block. */
  is_organic?: boolean;
  field_data: FacebookLeadField[];
};

/** Fetch the full lead by its leadgen_id. Needs the PAGE access token
 *  for the page that owns the form. */
export async function fetchLeadData(opts: {
  leadgenId: string;
  pageAccessToken: string;
}): Promise<FacebookLead> {
  const url = new URL(`${GRAPH}/${opts.leadgenId}`);
  url.searchParams.set(
    "fields",
    "id,created_time,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,is_organic,field_data",
  );
  url.searchParams.set("access_token", opts.pageAccessToken);
  const resp = await fetch(url.toString());
  if (!resp.ok) {
    throw new Error(
      `Fetch lead ${opts.leadgenId} failed: ${resp.status} ${await resp.text()}`,
    );
  }
  return (await resp.json()) as FacebookLead;
}

export type FacebookLeadForm = {
  id: string;
  name: string;
  status?: string;
};

/** List a page's lead-generation forms (id, name, status). Needs the
 *  PAGE access token. Follows `paging.next` at most once — pages rarely
 *  have more than 200 forms, and the picker UI doesn't need more. */
export async function listPageLeadForms(opts: {
  pageId: string;
  pageAccessToken: string;
}): Promise<FacebookLeadForm[]> {
  const all: FacebookLeadForm[] = [];
  let url: string | null =
    `${GRAPH}/${opts.pageId}/leadgen_forms?limit=100&fields=id,name,status&access_token=${encodeURIComponent(opts.pageAccessToken)}`;
  let hops = 0;
  while (url && hops < 2) {
    const resp: Response = await fetch(url);
    if (!resp.ok) {
      throw new Error(
        `FB leadgen_forms failed for ${opts.pageId}: ${resp.status} ${await resp.text()}`,
      );
    }
    const json = (await resp.json()) as {
      data?: FacebookLeadForm[];
      paging?: { next?: string };
    };
    all.push(...(json.data ?? []));
    url = json.paging?.next ?? null;
    hops += 1;
  }
  return all;
}

/**
 * List a form's submitted leads, newest first, stopping once they get
 * older than `since`. Needs the PAGE access token.
 *
 * Meta exposes no page-level `leads` edge — leads hang off each lead form —
 * so a backfill walks the page's forms and calls this per form. Only ids +
 * timestamps are pulled; the caller re-fetches each lead through the normal
 * `fetchLeadData` path so backfilled and webhook-delivered leads go through
 * exactly the same mapping.
 *
 * `hopLimit` bounds the paging so one page with a very long history can't
 * turn a backfill into an unbounded crawl.
 */
export async function listFormLeads(opts: {
  formId: string;
  pageAccessToken: string;
  since: Date;
  hopLimit?: number;
}): Promise<{ id: string; created_time: string }[]> {
  const out: { id: string; created_time: string }[] = [];
  const sinceMs = opts.since.getTime();
  let url: string | null =
    `${GRAPH}/${opts.formId}/leads?limit=100&fields=id,created_time&access_token=${encodeURIComponent(opts.pageAccessToken)}`;
  let hops = 0;
  const maxHops = opts.hopLimit ?? 5;
  while (url && hops < maxHops) {
    const resp: Response = await fetch(url);
    if (!resp.ok) {
      throw new Error(
        `FB form leads failed for ${opts.formId}: ${resp.status} ${await resp.text()}`,
      );
    }
    const json = (await resp.json()) as {
      data?: { id: string; created_time: string }[];
      paging?: { next?: string };
    };
    const batch = json.data ?? [];
    let reachedCutoff = false;
    for (const row of batch) {
      const ts = Date.parse(row.created_time);
      // Results come newest-first, so the first too-old row ends the walk.
      if (!Number.isNaN(ts) && ts < sinceMs) {
        reachedCutoff = true;
        break;
      }
      out.push(row);
    }
    if (reachedCutoff) break;
    url = json.paging?.next ?? null;
    hops += 1;
  }
  return out;
}

/** Resolve a lead form's human-readable name by id. Best-effort — returns
 *  null on any error so lead processing never fails just because the form
 *  name couldn't be fetched. Needs the PAGE access token. */
export async function fetchFormName(opts: {
  formId: string;
  pageAccessToken: string;
}): Promise<string | null> {
  try {
    const url = new URL(`${GRAPH}/${opts.formId}`);
    url.searchParams.set("fields", "name");
    url.searchParams.set("access_token", opts.pageAccessToken);
    const resp = await fetch(url.toString());
    if (!resp.ok) return null;
    const json = (await resp.json()) as { name?: string };
    return json.name ?? null;
  } catch {
    return null;
  }
}
