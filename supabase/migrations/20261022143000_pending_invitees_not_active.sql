-- ============================================================================
-- BUG-005 — invitees who have not accepted were stored as active users.
--
-- The add-user dialog inserted the roster row with status 'active', and the
-- invite path's attempt to downgrade it to 'pending' was an upsert on
-- (workspace_user_id, email) — a conflict target the table's only unique index
-- `(workspace_user_id, lower(email)) WHERE email <> ''` cannot satisfy, so it
-- failed on every call and only logged. Every invitee therefore counted as an
-- active, billable seat from the moment the owner typed their email.
--
-- The application now writes 'pending' and no longer bills unlinked rows with
-- an outstanding invitation, so this migration is NOT required for correct
-- billing. It brings the stored data in line with that rule so reports, the
-- admin console and anything else reading `status` see the truth.
--
-- Safe to run more than once.
-- ============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Allow the value the UI's "deactivate" writes                            */
/* -------------------------------------------------------------------------- */

-- The UI's status is active/inactive (Spec 11), but the check constraint only
-- ever allowed active/on_hold/pending/suspended, so a raw 'inactive' write
-- failed. The app now persists 'suspended' for "inactive"; widening the
-- constraint as well means nothing else can trip over the same mismatch.
alter table public.team_members
  drop constraint if exists team_members_status_check;

alter table public.team_members
  add constraint team_members_status_check
  check (status in ('active', 'inactive', 'on_hold', 'pending', 'suspended'));

/* -------------------------------------------------------------------------- */
/* 2. Re-mark stuck invitees as pending                                       */
/* -------------------------------------------------------------------------- */

-- An invitee is a row that:
--   * is stored 'active' but has never been linked to an account
--     (`accept_team_invitation` always stamps user_id on acceptance),
--   * has an outstanding invitation in one of the owner's teams,
--   * has never accepted one,
--   * is not the owner's own row, and
--   * does not belong to anyone who already holds a membership in the owner's
--     teams.
-- The last condition also keeps `on_roster_update_sync_membership` (which
-- drops memberships when a row leaves 'active') from touching anybody.
update public.team_members tm
   set status     = 'pending',
       updated_at = now()
 where tm.status = 'active'
   and tm.user_id is null
   and tm.email <> ''
   and exists (
     select 1
       from public.team_invitations i
       join public.teams t on t.id = i.team_id
      where t.owner_user_id = tm.workspace_user_id
        and lower(i.email) = lower(tm.email)
        and i.accepted_at is null
        and i.revoked_at is null
   )
   and not exists (
     select 1
       from public.team_invitations i
       join public.teams t on t.id = i.team_id
      where t.owner_user_id = tm.workspace_user_id
        and lower(i.email) = lower(tm.email)
        and i.accepted_at is not null
   )
   and not exists (
     select 1 from auth.users u
      where u.id = tm.workspace_user_id
        and lower(u.email) = lower(tm.email)
   )
   and not exists (
     select 1
       from public.team_memberships m
       join public.teams t on t.id = m.team_id
       join auth.users u on u.id = m.user_id
      where t.owner_user_id = tm.workspace_user_id
        and lower(u.email) = lower(tm.email)
   );
