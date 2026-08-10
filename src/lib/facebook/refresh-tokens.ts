/**
 * Proactive Facebook token refresh (scheduled job).
 *
 * FB long-lived user tokens last ~60 days. `refreshFacebookTokenIfNeeded`
 * (in client.ts) renews lazily, but only when a user actually opens the
 * integrations page — someone who's away for a couple of weeks near expiry
 * would lapse silently. This job scans ALL connected accounts with the
 * service-role admin client and renews any token inside the refresh window,
 * re-syncing page tokens (preserving each page's subscription toggle).
 *
 * Server-only. Invoked from /api/cron/refresh-facebook-tokens.
 */

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import {
  getGrantedScopes,
  listUserPages,
  refreshLongLivedUserToken,
  type FacebookConfig,
} from "./client";

/** Renew when the token has <= 10 days of life left. Wider than the lazy
 *  path's 7-day window because the cron runs at most daily, so we need
 *  headroom to catch a token before it lapses between runs. */
const REFRESH_WINDOW_MS = 10 * 24 * 60 * 60 * 1000;

export type FacebookRefreshResult = {
  ok: boolean;
  scanned: number;
  refreshed: number;
  expired: number;
  failed: number;
  error?: string;
};

export async function runFacebookTokenRefresh(): Promise<FacebookRefreshResult> {
  const base = { scanned: 0, refreshed: 0, expired: 0, failed: 0 };

  if (!process.env.FB_APP_ID || !process.env.FB_APP_SECRET) {
    // Integration not configured on this deploy — nothing to do.
    return { ok: true, ...base };
  }

  const admin = tryCreateAdminClient();
  if (!admin) {
    return { ok: false, ...base, error: "admin client unavailable" };
  }

  const { data, error } = await admin
    .from("user_integrations")
    .select("workspace_user_id, config")
    .eq("integration_id", "facebook-lead-forms")
    .eq("state", "connected");
  if (error) {
    return { ok: false, ...base, error: error.message };
  }

  const now = Date.now();
  let scanned = 0;
  let refreshed = 0;
  let expired = 0;
  let failed = 0;

  for (const row of data ?? []) {
    const cfg = row.config as Partial<FacebookConfig> | null;
    if (!cfg?.user_access_token || !cfg.expires_at) continue;
    const expMs = Date.parse(cfg.expires_at);
    if (Number.isNaN(expMs)) continue;
    scanned++;

    // Already lapsed — fb_exchange_token can't revive it; user must reconnect.
    if (expMs <= now) {
      expired++;
      continue;
    }
    // Still comfortably valid.
    if (expMs - now > REFRESH_WINDOW_MS) continue;

    const workspaceUserId = row.workspace_user_id as string;
    try {
      const tokens = await refreshLongLivedUserToken(cfg.user_access_token);
      const scopes = await getGrantedScopes(tokens.access_token).catch(
        () => cfg.scopes ?? [],
      );
      const newCfg: FacebookConfig = {
        user_access_token: tokens.access_token,
        user_id: cfg.user_id ?? "",
        user_name: cfg.user_name ?? "",
        expires_at: tokens.expires_at,
        scopes,
      };
      await admin
        .from("user_integrations")
        .update({ config: newCfg })
        .eq("workspace_user_id", workspaceUserId)
        .eq("integration_id", "facebook-lead-forms");

      // Page tokens derive from the user token — re-list and upsert them so
      // leadgen subscriptions keep working, preserving each page's toggle.
      const pages = await listUserPages(tokens.access_token);
      if (pages.length > 0) {
        const { data: existing } = await admin
          .from("facebook_pages")
          .select("page_id, is_subscribed, team_id")
          .eq("workspace_user_id", workspaceUserId);
        const prevMap = new Map(
          (existing ?? []).map((r) => [
            r.page_id as string,
            {
              isSubscribed: r.is_subscribed as boolean,
              teamId: (r.team_id as string | null) ?? null,
            },
          ]),
        );
        // A page that first appears during a token refresh has no team yet.
        // facebook_pages has no fill_team_id trigger, so a null would stick
        // and its leads would later be filed against a null team. Resolve
        // the owner's personal team as the fallback, mirroring the
        // team_id backfill in the phase-2 migration.
        let fallbackTeamId: string | null = null;
        if (pages.some((p) => !prevMap.has(p.id))) {
          const { data: personalTeamId } = await admin.rpc(
            "personal_team_id",
            { p_user_id: workspaceUserId },
          );
          fallbackTeamId = (personalTeamId as string | null) ?? null;
        }
        await admin.from("facebook_pages").upsert(
          pages.map((p) => {
            const prev = prevMap.get(p.id);
            return {
              workspace_user_id: workspaceUserId,
              team_id: prev?.teamId ?? fallbackTeamId,
              page_id: p.id,
              page_name: p.name,
              page_access_token: p.access_token,
              is_subscribed: prev?.isSubscribed ?? false,
            };
          }),
          { onConflict: "workspace_user_id,page_id" },
        );
      }
      refreshed++;
    } catch {
      failed++;
    }
  }

  return { ok: true, scanned, refreshed, expired, failed };
}
