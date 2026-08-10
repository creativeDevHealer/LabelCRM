"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import {
  DEFAULT_BACKFILL_DAYS,
  importLeadsForPage,
  MAX_BACKFILL_DAYS,
} from "@/lib/facebook/lead-backfill";
import {
  disconnectFacebook,
  getFacebookConfig,
  getLeadgenWebhookStatus,
  listPageLeadForms,
  listUserPages,
  refreshFacebookTokenIfNeeded,
  registerLeadgenWebhook,
  subscribePageToLeadgen,
  unsubscribePageFromLeadgen,
  type LeadgenWebhookStatus,
} from "@/lib/facebook/client";
import { billingGateError, billingReadGateError } from "@/lib/billing/access";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";

/** The public URL Meta must POST leadgen notifications to. Derived from
 *  NEXT_PUBLIC_SITE_URL so it matches the OAuth redirect origin. */
function leadgenCallbackUrl(): string | null {
  const base = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  if (!base) return null;
  return `${base}/api/webhooks/facebook/leadgen`;
}

export type FacebookPageStatus = {
  pageId: string;
  pageName: string;
  isSubscribed: boolean;
  lastError: string | null;
};

/**
 * Re-ask Facebook which pages we may access, and make `facebook_pages` match.
 *
 * Needed because the page list is otherwise only fetched at OAuth callback and
 * during a token refresh (which fires just before a ~60-day token lapses). A
 * user who changes the granted pages on Facebook's side — via the login dialog
 * or facebook.com/settings/business_integrations — would otherwise keep seeing
 * the old list here indefinitely.
 *
 * Also prunes: pages no longer granted are deleted rather than left behind.
 * A stale row is worse than a missing one — it shows a page as connected, and
 * possibly subscribed, when we can no longer read its leads at all.
 */
export async function syncFacebookPagesAction(): Promise<{
  ok?: true;
  added?: number;
  removed?: number;
  total?: number;
  error?: string;
}> {
  const gate = await billingGateError();
  if (gate) return { error: gate };

  const cfg = await getFacebookConfig();
  if (!cfg) return { error: "חשבון פייסבוק אינו מחובר" };

  let pages: Awaited<ReturnType<typeof listUserPages>>;
  try {
    pages = await listUserPages(cfg.user_access_token);
  } catch (err) {
    return {
      error: `שליפת העמודים נכשלה: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "לא מחובר." };

  const { data: existing } = await supabase
    .from("facebook_pages")
    .select("page_id, is_subscribed, team_id")
    .eq("workspace_user_id", userId);

  const previous = new Map(
    (existing ?? []).map((r) => [
      r.page_id as string,
      {
        isSubscribed: r.is_subscribed as boolean,
        teamId: (r.team_id as string | null) ?? null,
      },
    ]),
  );
  const grantedIds = new Set(pages.map((p) => p.id));

  if (pages.length > 0) {
    const currentTeamId = await getCurrentTeamId();
    const { error } = await supabase.from("facebook_pages").upsert(
      pages.map((p) => {
        const prev = previous.get(p.id);
        return {
          workspace_user_id: userId,
          // Keep an already-tracked page pointed at its original team — a
          // routine page re-sync must not re-route live lead flow just
          // because a different team is active in the UI right now.
          team_id: prev?.teamId ?? currentTeamId,
          page_id: p.id,
          page_name: p.name,
          page_access_token: p.access_token,
          // Preserve an existing toggle; default new pages to off so nothing
          // starts forwarding leads without the user asking for it.
          is_subscribed: prev?.isSubscribed ?? false,
        };
      }),
      { onConflict: "workspace_user_id,page_id" },
    );
    if (error) return { error: error.message };
  }

  const revoked = [...previous.keys()].filter((id) => !grantedIds.has(id));
  if (revoked.length > 0) {
    await supabase
      .from("facebook_pages")
      .delete()
      .eq("workspace_user_id", userId)
      .in("page_id", revoked);
  }

  revalidatePath("/dashboard/integrations");
  return {
    ok: true,
    added: pages.filter((p) => !previous.has(p.id)).length,
    removed: revoked.length,
    total: pages.length,
  };
}

/** UI helper — returns the connection status + connected account name +
 *  the list of pages the user has authorized (with their subscribe state).
 *
 *  Side effect: opportunistically renews the long-lived token when it's
 *  close to expiry (`refreshFacebookTokenIfNeeded`), and reports `expired`
 *  / `expiresSoon` so the UI can prompt a reconnect before leads stop
 *  flowing. */
export async function getFacebookStatusAction(): Promise<{
  connected: boolean;
  userName?: string;
  expiresAt?: string;
  expired: boolean;
  expiresSoon: boolean;
  pages: FacebookPageStatus[];
}> {
  const gate = await billingReadGateError();
  if (gate) {
    return { connected: false, expired: false, expiresSoon: false, pages: [] };
  }
  const refresh = await refreshFacebookTokenIfNeeded().catch(() => ({
    refreshed: false,
    expired: false,
  }));

  const cfg = await getFacebookConfig();
  if (!cfg) {
    return { connected: false, expired: false, expiresSoon: false, pages: [] };
  }
  const supabase = await createClient();
  const { data } = await supabase
    .from("facebook_pages")
    .select("page_id, page_name, is_subscribed, last_error")
    .order("page_name", { ascending: true });

  const expiresMs = Date.parse(cfg.expires_at);
  const now = Date.now();
  const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
  const expired =
    refresh.expired || (!Number.isNaN(expiresMs) && expiresMs <= now);
  const expiresSoon =
    !expired && !Number.isNaN(expiresMs) && expiresMs - now <= SEVEN_DAYS;

  return {
    connected: true,
    userName: cfg.user_name,
    expiresAt: cfg.expires_at,
    expired,
    expiresSoon,
    pages: (data ?? []).map((p) => ({
      pageId: p.page_id as string,
      pageName: p.page_name as string,
      isSubscribed: p.is_subscribed as boolean,
      lastError: (p.last_error as string | null) ?? null,
    })),
  };
}

/** Report whether the app-level `page`/`leadgen` webhook is registered
 *  with Meta, plus the callback URL the UI should show. This is the
 *  Meta-side plumbing that must exist for leads to actually arrive. */
export async function getFacebookWebhookStatusAction(): Promise<{
  status: LeadgenWebhookStatus;
  callbackUrl: string | null;
}> {
  const gate = await billingReadGateError();
  if (gate) {
    return {
      status: {
        configured: false,
        fields: [],
        leadgenActive: false,
        envReady: false,
      },
      callbackUrl: leadgenCallbackUrl(),
    };
  }
  const status = await getLeadgenWebhookStatus().catch(() => ({
    configured: false,
    fields: [] as string[],
    leadgenActive: false,
    envReady: false,
  }));
  return { status, callbackUrl: leadgenCallbackUrl() };
}

/** Register the app-level leadgen webhook with Meta automatically, so the
 *  admin doesn't have to configure it by hand in the App Dashboard. */
export async function configureFacebookWebhookAction(): Promise<{
  ok?: true;
  error?: string;
  status?: LeadgenWebhookStatus;
}> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const callbackUrl = leadgenCallbackUrl();
  if (!callbackUrl) {
    return {
      error:
        "חסר NEXT_PUBLIC_SITE_URL — לא ניתן לקבוע את כתובת ה-Webhook הציבורית.",
    };
  }
  try {
    await registerLeadgenWebhook({ callbackUrl });
    const status = await getLeadgenWebhookStatus();
    revalidatePath("/dashboard/integrations");
    return { ok: true, status };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "unknown" };
  }
}

export async function disconnectFacebookAction(): Promise<{
  ok?: true;
  error?: string;
}> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  try {
    // Best-effort: unsubscribe any pages we currently have subscribed.
    const supabase = await createClient();
    const { data: subs } = await supabase
      .from("facebook_pages")
      .select("page_id, page_access_token")
      .eq("is_subscribed", true);
    for (const sub of subs ?? []) {
      try {
        await unsubscribePageFromLeadgen({
          pageId: sub.page_id as string,
          pageAccessToken: sub.page_access_token as string,
        });
      } catch {
        /* swallow — disconnect proceeds regardless */
      }
    }
    await disconnectFacebook();
    revalidatePath("/dashboard/integrations");
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "unknown" };
  }
}

export type FacebookFormOption = {
  id: string;
  name: string;
  status?: string;
};

/** List a page's lead forms (for the per-page form picker) plus the
 *  page's currently saved selection. `selectedFormIds: null` means the
 *  legacy default — sync ALL forms. RLS scopes the page lookup to the
 *  caller's own rows, so the page token never leaves the server. */
export async function listPageFormsAction(pageId: string): Promise<{
  forms?: FacebookFormOption[];
  selectedFormIds?: string[] | null;
  error?: string;
}> {
  const gate = await billingReadGateError();
  if (gate) return { error: gate };
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("facebook_pages")
    .select("page_access_token, selected_form_ids")
    .eq("page_id", pageId)
    .maybeSingle();
  if (!row?.page_access_token) {
    return { error: "העמוד לא נמצא או שאין הרשאה" };
  }
  try {
    const forms = await listPageLeadForms({
      pageId,
      pageAccessToken: row.page_access_token as string,
    });
    const selected = row.selected_form_ids as unknown;
    return {
      forms: forms.map((f) => ({ id: f.id, name: f.name, status: f.status })),
      selectedFormIds: Array.isArray(selected)
        ? selected.map((v) => String(v))
        : null,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "unknown" };
  }
}

/** Persist which of a page's lead forms should be synced into the CRM.
 *  `formIds: null` = all forms (legacy behaviour); an array = only those
 *  forms (an empty array means "none"). The webhook processor filters
 *  incoming leads against this list. */
export async function savePageFormSelectionAction(opts: {
  pageId: string;
  formIds: string[] | null;
}): Promise<{ ok?: true; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const supabase = await createClient();
  const { error } = await supabase
    .from("facebook_pages")
    .update({
      selected_form_ids: opts.formIds,
      updated_at: new Date().toISOString(),
    })
    .eq("page_id", opts.pageId);
  if (error) return { error: error.message };
  revalidatePath("/dashboard/integrations");
  return { ok: true };
}

/**
 * Manually pull a page's recent leads into the CRM.
 *
 * The recovery path for leads the webhook never delivered — submitted
 * before the page was subscribed, or lost while the receiver was down.
 * Safe to run repeatedly: already-imported leads are recognised by their
 * `facebook_leads` row and skipped, so nothing is duplicated.
 *
 * Runs inline (not in `after`) because the caller wants the count back.
 */
export async function importFacebookLeadsAction(opts: {
  pageId: string;
  sinceDays?: number;
}): Promise<{
  ok?: true;
  scanned?: number;
  imported?: number;
  alreadyImported?: number;
  failed?: number;
  forms?: number;
  warnings?: string[];
  error?: string;
}> {
  const gate = await billingGateError();
  if (gate) return { error: gate };

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "לא מחובר." };

  // RLS scopes this read to the caller's own rows — confirms the page is
  // theirs before the backfill re-reads it with the service-role client.
  const { data: row } = await supabase
    .from("facebook_pages")
    .select("page_id")
    .eq("page_id", opts.pageId)
    .maybeSingle();
  if (!row) return { error: "העמוד לא נמצא או שאין הרשאה" };

  try {
    const res = await importLeadsForPage({
      workspaceUserId: userId,
      pageId: opts.pageId,
      sinceDays: Math.min(
        opts.sinceDays ?? DEFAULT_BACKFILL_DAYS,
        MAX_BACKFILL_DAYS,
      ),
    });
    revalidatePath("/dashboard/integrations");
    revalidatePath("/dashboard/contacts");
    return {
      ok: true,
      scanned: res.scanned,
      imported: res.imported,
      alreadyImported: res.alreadyImported,
      failed: res.failed,
      forms: res.forms,
      warnings: res.errors,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "unknown" };
  }
}

/** Toggle whether a page's lead form submissions are mirrored into
 *  the CRM. Subscribes or unsubscribes via the Graph API + updates the
 *  facebook_pages row. */
export async function toggleFacebookPageSubscriptionAction(opts: {
  pageId: string;
  subscribe: boolean;
}): Promise<{ ok?: true; error?: string }> {
  const gate = await billingGateError();
  if (gate) return { error: gate };
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "לא מחובר." };
  const { data: row } = await supabase
    .from("facebook_pages")
    .select("page_access_token")
    .eq("page_id", opts.pageId)
    .maybeSingle();
  if (!row?.page_access_token) {
    return { error: "page not found or not authorized" };
  }
  try {
    if (opts.subscribe) {
      await subscribePageToLeadgen({
        pageId: opts.pageId,
        pageAccessToken: row.page_access_token as string,
      });
    } else {
      await unsubscribePageFromLeadgen({
        pageId: opts.pageId,
        pageAccessToken: row.page_access_token as string,
      });
    }
    await supabase
      .from("facebook_pages")
      .update({
        is_subscribed: opts.subscribe,
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq("page_id", opts.pageId);

    if (opts.subscribe) {
      // Meta only pushes leads submitted AFTER the subscription exists, so
      // turning a page on would otherwise start from an empty slate and
      // leave every earlier submission stranded. Pull the recent history in
      // once, after the response — the import is idempotent on
      // (workspace_user_id, leadgen_id), so this can't duplicate anything.
      after(async () => {
        try {
          const res = await importLeadsForPage({
            workspaceUserId: userId,
            pageId: opts.pageId,
          });
          if (res.imported > 0) {
            console.info(
              `[fb-subscribe-backfill] imported ${res.imported} existing lead(s) for page ${opts.pageId}`,
            );
          }
          if (res.errors.length > 0) {
            console.warn(
              `[fb-subscribe-backfill] page ${opts.pageId}: ${res.errors.join("; ")}`,
            );
          }
        } catch (err) {
          console.error(
            `[fb-subscribe-backfill] page ${opts.pageId} failed:`,
            err,
          );
        }
      });
    }

    revalidatePath("/dashboard/integrations");
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown";
    await supabase
      .from("facebook_pages")
      .update({ last_error: msg, updated_at: new Date().toISOString() })
      .eq("page_id", opts.pageId);
    return { error: msg };
  }
}
