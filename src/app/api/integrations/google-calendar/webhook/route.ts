/**
 * Google Calendar push-notification webhook.
 * Google POSTs here when a watched calendar changes.
 */

import { NextResponse } from "next/server";
import { tryCreateAdminClient } from "@/lib/supabase/admin";

export async function POST(req: Request) {
  const token = req.headers.get("X-Goog-Channel-Token");
  const state = req.headers.get("X-Goog-Resource-State");

  // Google sends a sync notification on changes; "exists" is the
  // initial channel confirmation — both mean "pull now".
  if (token && (state === "sync" || state === "exists")) {
    try {
      const admin = tryCreateAdminClient();
      if (!admin) return NextResponse.json({ ok: true });
      const { data: row } = await admin
        .from("user_integrations")
        .select("config")
        .eq("workspace_user_id", token)
        .eq("integration_id", "google-calendar")
        .eq("state", "connected")
        .maybeSingle();

      if (row?.config) {
        const cfg = row.config as Record<string, unknown>;
        await admin
          .from("user_integrations")
          .update({
            config: {
              ...cfg,
              sync_requested_at: new Date().toISOString(),
            },
          })
          .eq("workspace_user_id", token)
          .eq("integration_id", "google-calendar");
      }
    } catch {
      /* Always return 200 so Google doesn't disable the channel. */
    }
  }

  return NextResponse.json({ ok: true });
}
