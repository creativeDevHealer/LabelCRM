"use server";

import { revalidatePath } from "next/cache";
import {
  disconnectFacebook,
  getFacebookConfig,
  subscribePageToLeadgen,
  unsubscribePageFromLeadgen,
} from "@/lib/facebook/client";
import { createClient } from "@/lib/supabase/server";

export type FacebookPageStatus = {
  pageId: string;
  pageName: string;
  isSubscribed: boolean;
  lastError: string | null;
};

/** UI helper — returns the connection status + connected account name +
 *  the list of pages the user has authorized (with their subscribe state). */
export async function getFacebookStatusAction(): Promise<{
  connected: boolean;
  userName?: string;
  expiresAt?: string;
  pages: FacebookPageStatus[];
}> {
  const cfg = await getFacebookConfig();
  if (!cfg) return { connected: false, pages: [] };
  const supabase = await createClient();
  const { data } = await supabase
    .from("facebook_pages")
    .select("page_id, page_name, is_subscribed, last_error")
    .order("page_name", { ascending: true });
  return {
    connected: true,
    userName: cfg.user_name,
    expiresAt: cfg.expires_at,
    pages: (data ?? []).map((p) => ({
      pageId: p.page_id as string,
      pageName: p.page_name as string,
      isSubscribed: p.is_subscribed as boolean,
      lastError: (p.last_error as string | null) ?? null,
    })),
  };
}

export async function disconnectFacebookAction(): Promise<{
  ok?: true;
  error?: string;
}> {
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

/** Toggle whether a page's lead form submissions are mirrored into
 *  the CRM. Subscribes or unsubscribes via the Graph API + updates the
 *  facebook_pages row. */
export async function toggleFacebookPageSubscriptionAction(opts: {
  pageId: string;
  subscribe: boolean;
}): Promise<{ ok?: true; error?: string }> {
  const supabase = await createClient();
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
