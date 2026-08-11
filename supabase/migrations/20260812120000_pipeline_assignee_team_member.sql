-- ============================================================================
-- pipeline_items.assignee_id → team_members (was: contacts)
--
-- Creating a project with a "מטפל" selected failed with:
--
--   insert or update on table "pipeline_items" violates foreign key constraint
--   "pipeline_items_assignee_id_fkey"
--
-- The "מטפל" picker used to list CONTACTS, and 20260605140000 constrained
-- `assignee_id` to `contacts(id)` accordingly. The picker was later moved to
-- the team roster — deliberately, because letting customers be selected as the
-- person responsible for a project was wrong (see the note on the pipeline
-- page, and the fallback comment in PipelineItemDrawer). Every writer now
-- sends a `team_members.id`:
--
--   NewPipelineItemDialog  → assignableMembers(teamMembers).id
--   PipelineItemDrawer     → memberOptions … onPick(c) => assigneeId: c.id
--
-- but the constraint was never migrated with them, so the database rejected
-- every id the UI could produce. The column was effectively write-only-null.
--
-- ── Existing rows ───────────────────────────────────────────────────────────
-- Rows assigned before the switch hold a CONTACT id, which the new constraint
-- would reject. They are handled in two steps:
--
--   1. Re-link where it is unambiguous — the roster has exactly one active
--      member with the same name, in the same workspace. This recovers the
--      link rather than discarding it.
--   2. Null whatever is left. Nothing visible is lost: `assignee` is a
--      denormalised TEXT copy of the name and is untouched, so the UI keeps
--      showing who is on the project (PipelineItemDrawer already falls back to
--      it). A null id is strictly better than a wrong one.
-- ============================================================================

alter table public.pipeline_items
  drop constraint if exists pipeline_items_assignee_id_fkey;

-- 1. Recover the link where exactly one active member matches by name.
--    `= 1` is the safety condition: two people sharing a name would make the
--    match a guess, and a wrong assignee is worse than an empty one.
update public.pipeline_items p
   set assignee_id = m.id
  from public.team_members m
 where p.assignee_id is not null
   and m.workspace_user_id = p.user_id
   and m.status = 'active'
   and trim(m.full_name) = trim(p.assignee)
   and trim(p.assignee) <> ''
   and not exists (
     select 1 from public.team_members t
      where t.id = p.assignee_id
   )
   and (
     select count(*) from public.team_members t2
      where t2.workspace_user_id = p.user_id
        and t2.status = 'active'
        and trim(t2.full_name) = trim(p.assignee)
   ) = 1;

-- 2. Drop any id that still points outside the roster.
update public.pipeline_items p
   set assignee_id = null
 where p.assignee_id is not null
   and not exists (
     select 1 from public.team_members m where m.id = p.assignee_id
   );

alter table public.pipeline_items
  add constraint pipeline_items_assignee_id_fkey
  foreign key (assignee_id)
  references public.team_members(id)
  on delete set null;

-- The index from 20260605140000 still applies (same column); recreated here
-- only so a fresh database that never ran that migration is not left without
-- it.
create index if not exists pipeline_items_assignee_id_idx
  on public.pipeline_items (assignee_id);
