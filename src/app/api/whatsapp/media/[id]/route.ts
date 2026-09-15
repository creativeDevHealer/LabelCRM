/**
 * WhatsApp media proxy — QA 31/08 §17, Spec 8 §13.2.
 *
 * WAHA stores attachments on its own host behind `X-Api-Key`. That key is a
 * SERVER-WIDE admin credential: it grants access to every tenant's session on
 * the box, so it must never reach a browser, and an `<img src="https://waha…">`
 * would either 401 or require shipping it to the client. Neither is acceptable.
 *
 * So the bytes come through here instead. The route resolves the message under
 * the caller's OWN session — the team-scoped DAL decides whether they may see
 * it — and only then fetches the file server-side.
 *
 * Spec 8 §13.2 — where the file comes from, in order:
 *
 *   1. our own copy in the private `whatsapp-media` bucket (the webhook makes
 *      one within seconds of a message arriving);
 *   2. WAHA's file URL, while WAHA still has it;
 *   3. a fresh download from WhatsApp through WAHA — imported history and
 *      files that aged off WAHA before this existed.
 *
 * Whatever came from 2 or 3 is copied into 1 on the way out, so it is fetched
 * from WAHA at most once.
 */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentTeamId } from "@/lib/db/teams";
import {
  loadMessageMedia,
  MEDIA_ROW_COLS,
  MEDIA_ROW_COLS_LEGACY,
  type MediaRow,
} from "@/lib/waha/media-store";
import {
  isInlineSafe,
  isMediaType,
  isMissingMediaColumnError,
  parseByteRange,
  resolveContentType,
} from "@/lib/whatsapp/media";

/** Node, not edge: reading media needs the WAHA key and the service role. */
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  // Not a row id — no point asking Postgres to fail on the cast.
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const teamId = await getCurrentTeamId();
  if (!teamId) return new NextResponse("Not found", { status: 404 });

  // Scoped by team as well as by id. RLS would enforce this anyway, but making
  // it explicit means the query cannot start returning other teams' rows if a
  // future policy change loosens the table. Everything below trusts this
  // check: the storage read and the WAHA fetch use server credentials.
  const full = await supabase
    .from("whatsapp_messages")
    .select(MEDIA_ROW_COLS)
    .eq("team_id", teamId)
    .eq("id", id)
    .maybeSingle();
  let message = full.data as unknown as MediaRow | null;
  if (full.error && isMissingMediaColumnError(full.error)) {
    // §13.2 migration not pushed yet — same row, old columns.
    const legacy = await supabase
      .from("whatsapp_messages")
      .select(MEDIA_ROW_COLS_LEGACY)
      .eq("team_id", teamId)
      .eq("id", id)
      .maybeSingle();
    message = legacy.data as unknown as MediaRow | null;
  }

  if (
    !message ||
    (!message.media_url && !message.media_path && !isMediaType(message.message_type))
  ) {
    return new NextResponse("Not found", { status: 404 });
  }

  const media = await loadMessageMedia(message);
  if (!media) {
    // Gone everywhere: WAHA dropped it before it was ever copied, and WhatsApp
    // no longer serves it either. A 404 lets the bubble say "not available"
    // instead of failing the page.
    return new NextResponse("Not available", { status: 404 });
  }

  const contentType = resolveContentType(
    media.contentType,
    message.media_mimetype,
    message.message_type,
  );
  const size = media.body.byteLength;

  const headers: Record<string, string> = {
    "Content-Type": contentType,
    // A WhatsApp message is immutable once sent, so the bytes behind one id
    // never change — but the response is per-user, so the cache must be
    // private. `immutable` stops a scrolled-back thread re-fetching every
    // image on every poll.
    "Cache-Control": "private, max-age=86400, immutable",
    // Media arrives from an external service and is served from our origin.
    // Only images (minus SVG), audio and video render inline; anything else is
    // forced to download so a hostile HTML attachment cannot execute in our
    // security context. §13.2: audio used to be forced to download too, which
    // is part of why a voice note would not play in the bubble.
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": isInlineSafe(contentType)
      ? "inline"
      : attachmentDisposition(message.media_filename),
    // Safari will not play audio or video from a server that ignores ranges.
    "Accept-Ranges": "bytes",
  };

  const range = parseByteRange(request.headers.get("range"), size);
  if (range === "unsatisfiable") {
    return new NextResponse(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  }
  if (range) {
    return new NextResponse(media.body.slice(range.start, range.end + 1), {
      status: 206,
      headers: {
        ...headers,
        "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
        "Content-Length": String(range.end - range.start + 1),
      },
    });
  }

  return new NextResponse(media.body, {
    headers: { ...headers, "Content-Length": String(size) },
  });
}

/** RFC 6266: an ASCII fallback plus the real (often Hebrew) name, encoded. */
function attachmentDisposition(filename: string | null | undefined): string {
  const name = filename?.trim();
  if (!name) return "attachment";
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
