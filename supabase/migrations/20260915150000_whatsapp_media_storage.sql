-- WhatsApp media: our own copy of every attachment, and the type/mimetype the
-- inbox needs to render it. Spec 8 §13.2 (voice messages).
--
-- In the client demo voice notes were not visible. Three things lined up:
--
--   · GOWS sends no top-level `type` for a voice note, so the webhook stored
--     every one as `chat` with an empty body — nothing to play;
--   · WAHA deletes a received file after 180 seconds by default, and keeps it
--     on a container path no volume covers, so even a correctly typed message
--     pointed at a file that was already gone;
--   · the media proxy only accepted URLs on the app's WAHA_BASE_URL, while
--     WAHA writes its OWN idea of its address (http://localhost:3000) into
--     them — so it refused every inbound attachment anyway.
--
-- The code fixes the first and third. This migration gives the second a
-- durable answer: the webhook copies each attachment into a private bucket
-- the moment it arrives, and the proxy serves from there.
--
--   1. `whatsapp_messages.media_path | media_mimetype | media_filename`.
--   2. The private `whatsapp-media` bucket.
--   3. Backfill: re-type the voice notes (and other media) already stored as
--      `chat`, and give their conversations a preview line.
--
-- Safe before the code, and the code is safe before this: every write and read
-- of the new columns falls back to the old column set when they are missing.

/* ===========================================================================
 * STEP 1 — columns
 * ========================================================================= */

alter table public.whatsapp_messages
  add column if not exists media_path text,
  add column if not exists media_mimetype text,
  add column if not exists media_filename text;

comment on column public.whatsapp_messages.media_path is
  'Spec 8 §13.2 — object path in the private whatsapp-media bucket, once the '
  'attachment has been copied off the WAHA server. Null until then; the media '
  'proxy falls back to WAHA (media_url, or a fresh download) while it is.';

comment on column public.whatsapp_messages.media_mimetype is
  'Spec 8 §13.2 — the attachment''s mimetype as WhatsApp reported it, e.g. '
  '"audio/ogg; codecs=opus" for a voice note. Decides the player when '
  'message_type alone is ambiguous (an audio file sent as a document).';

comment on column public.whatsapp_messages.media_filename is
  'Spec 8 §13.2 — the sender''s filename, for documents. Used to be written '
  'into `body`, which put the filename into the thread as if it were text.';

/* ===========================================================================
 * STEP 2 — the bucket
 * ========================================================================= */

-- Private, and deliberately WITHOUT any storage.objects policy. Every other
-- bucket in this project lets the browser read its own folder; this one is
-- read only by the service role, inside /api/whatsapp/media/[id], after that
-- route has checked the caller's team against the message row under RLS.
-- A policy here would be a second, independent answer to "who may hear this
-- voice note" — and the two could drift.
--
-- Object paths are <team_id>/<message row id>.<ext>.
insert into storage.buckets (id, name, public)
values ('whatsapp-media', 'whatsapp-media', false)
on conflict (id) do nothing;

/* ===========================================================================
 * STEP 3 — backfill what the old webhook mis-typed
 * ========================================================================= */

-- Mirrors deriveMessageType() in src/lib/whatsapp/media.ts for rows the webhook
-- stored with their raw payload. History-imported rows kept only a normalised
-- copy with no engine data; those are corrected by the next history sync,
-- which now fills type and media fields onto rows that already exist.
with derived as (
  select m.id,
         coalesce(
           case lower(m.raw #>> '{_data,Info,MediaType}')
             when 'ptt'      then 'ptt'
             when 'audio'    then 'audio'
             when 'image'    then 'image'
             when 'video'    then 'video'
             when 'gif'      then 'video'
             when 'document' then 'document'
             when 'sticker'  then 'sticker'
           end,
           case
             when m.raw #> '{_data,Message,audioMessage}' is not null then
               case when coalesce(m.raw #>> '{_data,Message,audioMessage,PTT}',
                                  m.raw #>> '{_data,Message,audioMessage,ptt}') = 'true'
                    then 'ptt' else 'audio' end
             when m.raw #> '{_data,Message,imageMessage}'    is not null then 'image'
             when m.raw #> '{_data,Message,videoMessage}'    is not null then 'video'
             when m.raw #> '{_data,Message,documentMessage}' is not null then 'document'
             when m.raw #> '{_data,Message,stickerMessage}'  is not null then 'sticker'
           end,
           case
             when m.raw #>> '{media,mimetype}' like 'audio/%' then 'audio'
             when m.raw #>> '{media,mimetype}' like 'image/%' then 'image'
             when m.raw #>> '{media,mimetype}' like 'video/%' then 'video'
             when m.raw #>> '{media,mimetype}' is not null    then 'document'
           end,
           case when m.raw ->> 'hasMedia' = 'true' then 'document' end
         ) as message_type,
         coalesce(
           m.raw #>> '{media,mimetype}',
           m.raw #>> '{_data,Message,audioMessage,mimetype}',
           m.raw #>> '{_data,Message,imageMessage,mimetype}',
           m.raw #>> '{_data,Message,videoMessage,mimetype}',
           m.raw #>> '{_data,Message,documentMessage,mimetype}'
         ) as media_mimetype,
         m.raw #>> '{media,filename}' as media_filename,
         coalesce(m.raw #>> '{media,url}', m.raw ->> 'mediaUrl') as media_url
    from public.whatsapp_messages m
   where m.message_type = 'chat'
     and m.raw is not null
)
update public.whatsapp_messages m
   set message_type   = d.message_type,
       media_mimetype = coalesce(m.media_mimetype, d.media_mimetype,
                                 case when d.message_type = 'ptt'
                                      then 'audio/ogg; codecs=opus' end),
       media_filename = coalesce(m.media_filename, d.media_filename),
       media_url      = coalesce(m.media_url, d.media_url),
       -- A media message's empty body was stored as ''. Null says "no
       -- caption", which is what the bubble and the preview test for.
       body           = nullif(m.body, '')
  from derived d
 where d.id = m.id
   and d.message_type is not null;

-- Conversations whose latest message is one of those, and whose list line is
-- therefore blank. Same labels as messagePreviewText().
update public.whatsapp_chats c
   set last_message_text = case lm.message_type
                             when 'ptt'      then '🎤 הודעה קולית'
                             when 'voice'    then '🎤 הודעה קולית'
                             when 'audio'    then '🎧 קובץ שמע'
                             when 'image'    then '📷 תמונה'
                             when 'video'    then '🎥 סרטון'
                             when 'document' then '📎 קובץ'
                             when 'sticker'  then '🙂 מדבקה'
                           end
  from (
    select distinct on (chat_row_id) chat_row_id, message_type, body
      from public.whatsapp_messages
     order by chat_row_id, sent_at desc
  ) lm
 where lm.chat_row_id = c.id
   and coalesce(c.last_message_text, '') = ''
   and coalesce(lm.body, '') = ''
   and lm.message_type in ('ptt', 'voice', 'audio', 'image', 'video', 'document', 'sticker');
