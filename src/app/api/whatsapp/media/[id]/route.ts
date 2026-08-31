/**
 * WhatsApp media proxy — QA 31/08 §17.
 *
 * WAHA stores attachments on its own host behind `X-Api-Key`. That key is a
 * SERVER-WIDE admin credential: it grants access to every tenant's session on
 * the box, so it must never reach a browser, and an `<img src="https://waha…">`
 * would either 401 or require shipping it to the client. Neither is acceptable.
 *
 * So the bytes come through here instead. The route resolves the message under
 * the caller's OWN session — the team-scoped DAL decides whether they may see
 * it — and only then fetches from WAHA with the key attached, server-side.
 *
 * This covers inbound attachments too, which previously rendered as a bare
 * `[image]` placeholder because there was no way to display them.
 */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import { fetchMedia } from "@/lib/waha/client";

/** Node, not edge: `fetchMedia` reads WAHA_API_KEY and buffers the response. */
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const teamId = await getCurrentTeamId();
  if (!teamId) return new NextResponse("Not found", { status: 404 });

  // Scoped by team as well as by id. RLS would enforce this anyway, but making
  // it explicit means the query cannot start returning other teams' rows if a
  // future policy change loosens the table.
  const { data: message } = await supabase
    .from("whatsapp_messages")
    .select("media_url, message_type")
    .eq("team_id", teamId)
    .eq("id", id)
    .maybeSingle<{ media_url: string | null; message_type: string }>();

  if (!message?.media_url) {
    return new NextResponse("Not found", { status: 404 });
  }

  // `fetchMedia` refuses any URL that is not on the configured WAHA host — see
  // the SSRF note there. `media_url` originates in a webhook payload, which is
  // attacker-influenced input.
  const media = await fetchMedia(message.media_url);
  if (!media) {
    // Most often the attachment has aged off the WAHA server. A 404 lets the
    // thread render a broken-attachment placeholder instead of failing the page.
    return new NextResponse("Not available", { status: 404 });
  }

  return new NextResponse(media.body, {
    headers: {
      "Content-Type": media.contentType,
      // A WhatsApp message is immutable once sent, so the bytes behind one id
      // never change — but the response is per-user, so the cache must be
      // private. `immutable` stops a scrolled-back thread re-fetching every
      // image on every poll.
      "Cache-Control": "private, max-age=86400, immutable",
      // Media arrives from an external service and is served from our origin.
      // Forcing a download rather than inline rendering for anything that is
      // not obviously an image keeps a hostile SVG or HTML attachment from
      // executing in our security context.
      "X-Content-Type-Options": "nosniff",
      ...(media.contentType.startsWith("image/") &&
      media.contentType !== "image/svg+xml"
        ? {}
        : { "Content-Disposition": "attachment" }),
    },
  });
}
