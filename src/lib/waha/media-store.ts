/**
 * Our own copy of WhatsApp attachments — Spec 8 §13.2 (voice messages).
 *
 * WAHA keeps a received file for 180 seconds by default
 * (`WHATSAPP_FILES_LIFETIME`), in a container folder no volume covered. A voice
 * note nobody opened within three minutes was gone for good, and a container
 * restart took everything with it. So every attachment is copied into the
 * private `whatsapp-media` bucket as soon as it arrives, and the proxy serves
 * from there. WAHA becomes the fallback, not the store.
 *
 * Three ways in, one store:
 *
 *   webhook      archiveInBackground() — after the response, so WAHA's
 *                delivery is acknowledged at the usual speed
 *   proxy        loadMessageMedia() — storage, else WAHA's URL, else ask WAHA
 *                to download it from WhatsApp again; whatever had to be
 *                fetched is archived on the way out
 *   our own send saveMediaToStorage() with the bytes we just sent
 *
 * Every step is best-effort. A failed copy leaves `media_url` in place and the
 * proxy fetches on demand, exactly as it did before this existed.
 *
 * Server-only — uses the service-role client.
 */

import { after } from "next/server";

import { tryCreateAdminClient } from "@/lib/supabase/admin";
import {
  fetchMedia,
  fetchWahaMessage,
  sessionNameFor,
} from "@/lib/waha/client";
import {
  extensionForMimetype,
  isMediaType,
  isMissingMediaColumnError,
  resolveContentType,
} from "@/lib/whatsapp/media";

export const WHATSAPP_MEDIA_BUCKET = "whatsapp-media";

/**
 * Above this the file stays on WAHA only. WhatsApp documents go to 100MB, and
 * buffering one through a serverless function twice is not worth it for a CRM
 * thread. A voice note is tens of kilobytes.
 */
export const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;

type Admin = NonNullable<ReturnType<typeof tryCreateAdminClient>>;

/** The message columns this module reads. The §13.2 ones are optional
 *  because the migration may not have been pushed yet. */
export type MediaRow = {
  id: string;
  workspace_user_id: string;
  team_id: string | null;
  chat_id: string;
  external_id: string;
  message_type: string;
  media_url: string | null;
  media_path?: string | null;
  media_mimetype?: string | null;
  media_filename?: string | null;
};

export type LoadedMedia = { body: ArrayBuffer; contentType: string };

/**
 * Run work after the response has been sent.
 *
 * `after()` keeps a serverless invocation alive until the work settles; it
 * only exists inside a request. Called from anywhere else (a script, a test)
 * there is no response to wait for, so the task simply runs.
 */
export function runAfterResponse(task: () => Promise<unknown>): void {
  const guarded = () =>
    task().then(
      () => undefined,
      (err) => {
        console.error("[waha-media] background task failed", err);
      },
    );
  try {
    after(guarded);
  } catch {
    void guarded();
  }
}

/** `<team>/<message row id>.<ext>` — team-scoped, and unique per message. */
export function storagePathFor(
  row: Pick<MediaRow, "id" | "team_id" | "workspace_user_id">,
  mimetype: string | null | undefined,
): string {
  return `${row.team_id ?? row.workspace_user_id}/${row.id}.${extensionForMimetype(mimetype)}`;
}

/**
 * Upload `body` as this message's attachment and point the row at it.
 *
 * `mimetype` becomes both the object's content type and the row's
 * `media_mimetype`: it describes the bytes we will serve, which for our own
 * sends is the browser's recording rather than whatever WhatsApp re-encoded.
 */
export async function saveMediaToStorage(
  admin: Admin,
  row: Pick<MediaRow, "id" | "team_id" | "workspace_user_id">,
  body: ArrayBuffer,
  mimetype: string | null | undefined,
): Promise<string | null> {
  const size = body.byteLength;
  if (!size || size > MAX_ARCHIVE_BYTES) return null;

  const path = storagePathFor(row, mimetype);
  const { error } = await admin.storage
    .from(WHATSAPP_MEDIA_BUCKET)
    .upload(path, body, {
      contentType: mimetype || "application/octet-stream",
      // Same path for the same message, so a retry or a race between the
      // webhook and the proxy converges on one object.
      upsert: true,
    });
  if (error) {
    console.error("[waha-media] upload failed", path, error.message);
    return null;
  }

  const { error: rowErr } = await admin
    .from("whatsapp_messages")
    .update({
      media_path: path,
      ...(mimetype ? { media_mimetype: mimetype } : {}),
    })
    .eq("id", row.id);
  if (rowErr) {
    console.error("[waha-media] row update failed", rowErr.message);
    return null;
  }
  return path;
}

/**
 * Fetch the attachment from WAHA: its file URL first, then — when that has
 * expired or never existed — a fresh download from WhatsApp via WAHA.
 *
 * The second path is what makes imported history playable: the importer asks
 * WAHA for `downloadMedia=false` (pulling every file on the phone at connect
 * would be minutes of traffic), so those rows arrive with no URL at all.
 */
async function retrieveFromWaha(
  admin: Admin | null,
  row: MediaRow,
): Promise<LoadedMedia | null> {
  if (row.media_url) {
    const hit = await fetchMedia(row.media_url);
    if (hit) return hit;
  }

  // A `local-…` id is our own placeholder for a send WAHA returned no id for;
  // WhatsApp has never heard of it.
  if (row.external_id.startsWith("local-")) return null;
  if (!row.media_url && !isMediaType(row.message_type)) return null;

  let message: Record<string, unknown> | null = null;
  try {
    message = await fetchWahaMessage(
      sessionNameFor(row.workspace_user_id),
      row.chat_id,
      row.external_id,
    );
  } catch (err) {
    console.warn("[waha-media] re-download failed", row.external_id, err);
    return null;
  }
  const url = (message?.media as { url?: unknown } | null | undefined)?.url;
  if (typeof url !== "string" || !url) return null;

  const fresh = await fetchMedia(url);
  if (fresh && admin) {
    // Remember the fresh address, so a failed archive below still leaves the
    // next request something to try before asking WhatsApp again.
    await admin
      .from("whatsapp_messages")
      .update({ media_url: url })
      .eq("id", row.id);
  }
  return fresh;
}

/**
 * The bytes behind a message, for the proxy. `row` must already have passed
 * the caller's team check — this reads with the service role.
 */
export async function loadMessageMedia(
  row: MediaRow,
): Promise<LoadedMedia | null> {
  const admin = tryCreateAdminClient();

  if (admin && row.media_path) {
    const { data, error } = await admin.storage
      .from(WHATSAPP_MEDIA_BUCKET)
      .download(row.media_path);
    if (data && !error) {
      return {
        body: await data.arrayBuffer(),
        contentType: resolveContentType(
          data.type,
          row.media_mimetype,
          row.message_type,
        ),
      };
    }
    // Deleted by hand, or the bucket was recreated — WAHA may still have it.
    console.warn("[waha-media] stored copy unreadable", row.media_path, error?.message);
  }

  const fetched = await retrieveFromWaha(admin, row);
  if (!fetched) return null;

  // Archive what we just had to fetch, unless the §13.2 columns are missing
  // (a legacy row shape has no `media_path` key at all) — then there is
  // nowhere to record the copy.
  if (admin && "media_path" in row && !row.media_path) {
    const mimetype = row.media_mimetype || fetched.contentType;
    // A copy: the original buffer is about to become the response body.
    const copy = fetched.body.slice(0);
    runAfterResponse(() => saveMediaToStorage(admin, row, copy, mimetype));
  }

  return {
    body: fetched.body,
    contentType: resolveContentType(
      fetched.contentType,
      row.media_mimetype,
      row.message_type,
    ),
  };
}

const ROW_COLS =
  "id, workspace_user_id, team_id, chat_id, external_id, message_type, media_url, media_path, media_mimetype, media_filename";
const ROW_COLS_LEGACY =
  "id, workspace_user_id, team_id, chat_id, external_id, message_type, media_url";

/**
 * Copy one message's attachment into storage. Idempotent: a row that already
 * has a stored copy is left alone.
 */
export async function archiveMessageMedia(
  workspaceUserId: string,
  externalId: string,
): Promise<boolean> {
  const admin = tryCreateAdminClient();
  if (!admin) return false;

  const { data, error } = await admin
    .from("whatsapp_messages")
    .select(ROW_COLS)
    .eq("workspace_user_id", workspaceUserId)
    .eq("external_id", externalId)
    .maybeSingle();
  if (error) {
    // Pre-migration: no column to record a copy in, and no bucket either.
    if (!isMissingMediaColumnError(error)) {
      console.error("[waha-media] row lookup failed", error.message);
    }
    return false;
  }

  const row = data as unknown as MediaRow | null;
  if (!row) return false;
  if (row.media_path) return true;
  if (!row.media_url && !isMediaType(row.message_type)) return false;

  const fetched = await retrieveFromWaha(admin, row);
  if (!fetched) return false;
  const path = await saveMediaToStorage(
    admin,
    row,
    fetched.body,
    row.media_mimetype || fetched.contentType,
  );
  return Boolean(path);
}

/** The webhook's entry point: archive after WAHA has had its 200. */
export function archiveInBackground(
  workspaceUserId: string,
  externalId: string,
): void {
  runAfterResponse(() => archiveMessageMedia(workspaceUserId, externalId));
}

/** Exported for the proxy, which reads the same row under the caller's RLS. */
export const MEDIA_ROW_COLS = ROW_COLS;
export const MEDIA_ROW_COLS_LEGACY = ROW_COLS_LEGACY;
