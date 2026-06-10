-- ============================================================================
-- Spec 9.1 — add external_id + source columns to calendar_events.
--
-- Previously the Google Calendar sync stashed `gcal:<google-id>` inside
-- the `linked_entity` text field. That worked as dedup, but the field
-- is ALSO rendered in the UI (participants section, linked-contact
-- chip, etc) so the gcal: tag was leaking visibly.
--
-- This migration adds first-class columns:
--   - external_id : the provider's event id (Google's eventId)
--   - source      : 'local' | 'google' — distinguishes which side
--                   originated the row, so on disconnect we can clean
--                   up just the imported ones.
--
-- Backfill: existing rows whose `linked_entity` carries a `gcal:<id>`
-- tag have their tag extracted into `external_id` and stripped from
-- `linked_entity`.
-- ============================================================================

alter table public.calendar_events
  add column if not exists external_id text,
  add column if not exists source text not null default 'local'
    check (source in ('local', 'google'));

-- One row per (user, external_id) so two Google events with the same
-- id can't collide. Partial index — only enforced when external_id
-- is non-null. Note: `calendar_events.user_id` is the owning auth.users
-- column (set at row creation), not `workspace_user_id`.
create unique index if not exists calendar_events_external_id_unique
  on public.calendar_events (user_id, external_id)
  where external_id is not null;

-- Backfill existing rows: pull the `gcal:<id>` tag out of linked_entity.
update public.calendar_events
set
  external_id = regexp_replace(linked_entity, '^.*gcal:([^\s;]+).*$', '\1'),
  source = 'google',
  -- Strip the gcal: tag from linked_entity so it stops leaking to UI.
  -- Keep any other content the user had in there.
  linked_entity = trim(both ';' from regexp_replace(linked_entity, 'gcal:[^\s;]+;?', '', 'g'))
where linked_entity ~ 'gcal:[^\s;]+';

comment on column public.calendar_events.external_id is
  'Provider event id (e.g. Google event id). Pairs with `source` to identify the origin and dedup syncs.';
comment on column public.calendar_events.source is
  '"local" = created in CRM. "google" = mirrored from Google Calendar. Drives disconnect cleanup.';
