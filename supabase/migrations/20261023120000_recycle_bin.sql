-- ============================================================================
-- Recycle Bin ("סל מחזור") — client request, Ron, 2026-10-22.
--
-- Deleting a contact, project (pipeline_items), task, document or calendar
-- event no longer destroys it. The server action snapshots the row AND
-- everything the delete would take with it (ON DELETE CASCADE children, and
-- the ids of rows whose reference ON DELETE SET NULL would blank), writes the
-- snapshot here, and only then really deletes. Restore re-inserts the snapshot
-- with the ORIGINAL ids and re-attaches the nulled references. Rows here are
-- purged permanently after 30 days by /api/cron/recycle-bin-purge, together
-- with the storage objects the entity owned (PDFs, contact files, project
-- attachments) — those are deliberately NOT removed at delete time.
--
-- Why a snapshot table and not a `deleted_at` flag on every entity table:
-- a flag would have to be excluded by every read query, dashboard aggregate,
-- plan-quota count, AI tool and RLS policy in the app — each one a place a
-- "deleted" row could leak back. With a snapshot the live tables only ever
-- contain live rows, so nothing else has to change.
--
-- Access model
--   · SELECT: a team member sees the bin rows of their team only for the entity
--     types they are allowed to DELETE — i.e. the module is in
--     writable_team_ids(module) ('edit' on the role, or team owner, or a Super
--     Admin impersonating in 'admin' mode — see 20260811120000). The same rule
--     governs restore and permanent delete (the server re-reads the row through
--     this policy before acting).
--   · INSERT / UPDATE / DELETE: no policy for anon/authenticated — only server
--     code using the service role writes here. Letting a user insert snapshot
--     rows directly would let them forge a payload and "restore" arbitrary rows
--     past the plan quotas (restore deliberately skips quota gates), so writes
--     go through server code that has already verified the caller's permission
--     against the live rows.
--
-- One InitPlan per module: each `team_id in (select writable_team_ids('…'))`
-- subquery is uncorrelated, so Postgres evaluates it once per statement.
-- ============================================================================

create table if not exists public.recycle_bin (
  id               uuid primary key default gen_random_uuid(),
  team_id          uuid not null references public.teams(id) on delete cascade,
  entity_type      text not null
                     check (entity_type in (
                       'contact', 'pipeline_item', 'task', 'document', 'calendar_event'
                     )),
  -- The deleted row's own id. Restore re-inserts under this id, so links
  -- elsewhere (URLs, mentions, broadcast recipients…) resolve again.
  entity_id        uuid not null,
  -- Display name captured at delete time (the row itself is gone).
  title            text not null default '',
  -- { v, row, children: {table: rows[]}, refs: {"table.column": ids[]}, meta }
  payload          jsonb not null,
  -- Storage objects owned by the entity: [{ bucket, path? , prefix?, url? }].
  -- Removed only on permanent purge.
  storage_objects  jsonb not null default '[]'::jsonb,
  deleted_by       uuid references auth.users(id) on delete set null,
  -- Captured at delete time so the bin still says who deleted it after that
  -- user leaves the team.
  deleted_by_name  text not null default '',
  deleted_at       timestamptz not null default now(),
  purge_after      timestamptz not null default (now() + interval '30 days')
);

create index if not exists recycle_bin_team_deleted_idx
  on public.recycle_bin (team_id, deleted_at desc);
create index if not exists recycle_bin_purge_after_idx
  on public.recycle_bin (purge_after);
create index if not exists recycle_bin_entity_idx
  on public.recycle_bin (entity_type, entity_id);

alter table public.recycle_bin enable row level security;

drop policy if exists "team_select_deletable" on public.recycle_bin;
create policy "team_select_deletable" on public.recycle_bin
  for select using (
       (entity_type = 'contact'
          and team_id in (select public.writable_team_ids('contacts')))
    or (entity_type = 'pipeline_item'
          and team_id in (select public.writable_team_ids('pipeline')))
    or (entity_type = 'task'
          and team_id in (select public.writable_team_ids('tasks')))
    or (entity_type = 'document'
          and team_id in (select public.writable_team_ids('documents')))
    or (entity_type = 'calendar_event'
          and team_id in (select public.writable_team_ids('calendar')))
  );

-- Belt and braces on top of "no write policies": the table is never written
-- with a user's JWT.
revoke all on public.recycle_bin from anon;
revoke insert, update, delete, truncate on public.recycle_bin from authenticated;
grant select on public.recycle_bin to authenticated;

comment on table public.recycle_bin is
  'Recycle Bin: snapshots of deleted contacts / projects / tasks / documents / '
  'calendar events, restorable for 30 days, then purged by the daily cron. '
  'Written only by server code with the service role.';
