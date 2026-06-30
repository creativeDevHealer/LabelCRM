/**
 * Register Google Calendar push-notification channels so changes
 * on Google trigger an immediate CRM sync (near real-time).
 */

import {
  getGoogleCalendarConfig,
  listGoogleCalendarList,
  saveGoogleCalendarConfig,
  watchGoogleCalendarEvents,
} from "@/lib/google-calendar/client";
import { createClient } from "@/lib/supabase/server";
import crypto from "node:crypto";

export type WatchChannel = {
  calendarId: string;
  resourceId: string;
  expiration: number;
};

function webhookBaseUrl(): string | null {
  const site = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  if (!site) return null;
  return `${site}/api/integrations/google-calendar/webhook`;
}

/** (Re)register watch channels for every owner/writer calendar. */
export async function ensureGoogleCalendarWatches(): Promise<void> {
  const cfg = await getGoogleCalendarConfig();
  if (!cfg) return;
  const webhookUrl = webhookBaseUrl();
  if (!webhookUrl) return;

  const now = Date.now();
  const existing = cfg.watch_channels ?? {};
  const stillValid = Object.values(existing).some(
    (ch) => ch.expiration > now + 60 * 60 * 1000,
  );
  if (stillValid) return;

  const allCals = await listGoogleCalendarList();
  const targets = allCals.filter(
    (c) =>
      c.selected !== false &&
      (c.accessRole === "owner" || c.accessRole === "writer"),
  );

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return;

  const watch_channels: Record<string, WatchChannel> = {};
  for (const cal of targets) {
    const channelId = `gcal-${userId.slice(0, 8)}-${cal.id.slice(0, 12)}-${crypto.randomBytes(4).toString("hex")}`;
    try {
      const res = await watchGoogleCalendarEvents({
        calendarId: cal.id,
        channelId,
        webhookUrl,
        token: userId,
      });
      watch_channels[channelId] = {
        calendarId: cal.id,
        resourceId: res.resourceId,
        expiration: Number(res.expiration),
      };
    } catch {
      /* One bad calendar shouldn't block the rest. */
    }
  }

  await saveGoogleCalendarConfig({
    ...cfg,
    watch_channels,
  });
}

/** User id carried in the X-Goog-Channel-Token header. */
export function userIdFromWatchToken(token: string | null): string | null {
  if (!token) return null;
  return token;
}
