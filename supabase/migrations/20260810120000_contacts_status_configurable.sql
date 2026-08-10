-- ============================================================================
-- contacts.status — drop the stale hardcoded CHECK constraint.
--
-- The original contacts table (20260519120000_contacts.sql) declared:
--
--   status text not null default 'חדש'
--     check (status in ('חדש','בטיפול','אבוד','פעיל','ללא הצלחה','חוסר רלוונטיות'))
--
-- Postgres auto-named that inline constraint `contacts_status_check`.
--
-- 20260711120000_contact_statuses_and_broadcasts.sql then made statuses
-- per-team configurable via `public.contact_statuses` — teams can rename,
-- delete and add statuses freely — but it never dropped the constraint. The
-- allow-list has been frozen at the six original values ever since, so any
-- contact carrying a custom status is rejected with a 23514 check violation.
--
-- This bit the Facebook lead importer hardest: `resolveNewLeadStatus` could
-- resolve to 'ליד חדש' (or to whatever a team renamed its 'start' status to),
-- every such INSERT failed, and the lead was recorded as `failed` in
-- facebook_leads with no contact ever created. It equally blocks any team
-- that customised its statuses from saving a contact by hand.
--
-- `contact_statuses` (+ its unique (team_id, name)) is the real source of
-- truth now, so the column-level allow-list is simply wrong. Drop it and
-- keep NOT NULL + the default.
-- ============================================================================

alter table public.contacts
  drop constraint if exists contacts_status_check;

-- Absorb any status string that predates / diverges from the team's
-- configured list, so every existing contact still maps to a real kanban
-- column instead of silently falling outside the picker. Mirrors the
-- backfill in 20260711120000. Idempotent via the unique (team_id, name).
insert into public.contact_statuses (team_id, user_id, name, system_type, position)
  select distinct c.team_id, t.owner_user_id, trim(c.status), 'in_progress', 90
    from public.contacts c
    join public.teams t on t.id = c.team_id
   where nullif(trim(c.status), '') is not null
on conflict (team_id, name) do nothing;
