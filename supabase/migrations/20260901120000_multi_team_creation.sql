-- Multi-team creation — QA 31/08 §9, §10, §11.
--
-- "Currently, there does not appear to be an option to create a new team.
--  Please add the ability to create additional teams. For now, the maximum
--  should be: up to 10 teams / companies."
--
-- What was already true before this migration, and is worth stating because it
-- is most of §10 and all of §11:
--
--   * every business table carries `team_id` and is scoped by the
--     `readable_team_ids()` / `writable_team_ids()` RLS helpers, so two teams
--     are separated by Postgres rather than by application code;
--   * `system_settings` is one row per team (20260721120000), so settings and
--     company identity are already per-company;
--   * `billing_subscriptions` is keyed BY `team_id` (20260806120000), so
--     "1 team = 1 company = 1 CRM = 1 subscription" is the shape the billing
--     schema already has. A newly created team simply has no subscription row
--     and is paywalled until it buys one.
--
--   * `teams` already had a `self_insert_teams` INSERT policy allowing a user
--     to create a team they own. The 2026-06 comment on it says team creation
--     is "Phase 3"; this migration is that phase.
--
-- So the only things genuinely missing were the CAP and the guarantee that a
-- self-created team gets its owner membership. Both belong in the database:
--
--   * the cap, because a limit enforced only in a server action is a limit that
--     a second code path (import, admin console, a future API) forgets;
--   * the membership, because a team whose owner is not a member is invisible
--     to `member_select_teams` — the creator would create a team and instantly
--     lose the ability to see it.

/* ===========================================================================
 * STEP 1 — cap owned teams at 10
 * ========================================================================= */

/**
 * SECURITY DEFINER so the count is authoritative. Without it the COUNT runs
 * under the caller's RLS, which only sees teams they hold a membership row for
 * — so a team with a missing membership would be invisible and the cap could be
 * exceeded. (The owner-membership trigger below plus its backfill make that
 * state impossible going forward; this removes the dependency anyway, because a
 * limit that silently under-counts is not a limit.)
 *
 * Counted over teams the user OWNS, not teams they belong to.
 *
 * Membership is someone else's invitation and someone else's subscription;
 * capping it would mean a consultant could be locked out of a client's
 * workspace because of how many of their own companies they run. §9's limit is
 * about how many companies you can create, and creating is owning.
 */
create or replace function public.enforce_team_creation_limit()
returns trigger language plpgsql security definer
set search_path = public
as $$
declare
  v_owned integer;
  v_limit constant integer := 10;
begin
  select count(*) into v_owned
    from public.teams
   where owner_user_id = new.owner_user_id;

  if v_owned >= v_limit then
    -- P0001 with a Hebrew message: this surfaces to the user through the
    -- server action, which matches on the errcode rather than the text.
    raise exception 'TEAM_LIMIT_REACHED: max % teams per owner', v_limit
      using errcode = 'P0001';
  end if;

  return new;
end $$;

comment on function public.enforce_team_creation_limit() is
  'QA 31/08 §9 — caps a user at 10 owned teams/companies. Counts owned teams '
  'only; teams joined by invitation are uncapped.';

drop trigger if exists enforce_team_limit on public.teams;
create trigger enforce_team_limit
  before insert on public.teams
  for each row execute function public.enforce_team_creation_limit();

/* ===========================================================================
 * STEP 2 — every team gets its owner as a member, automatically
 * ========================================================================= */

/**
 * The signup provisioning trigger already inserts this row for the personal
 * team. Doing it here as well is deliberate rather than redundant: it makes the
 * invariant "the owner is always a member" hold for EVERY insert path, so the
 * new server action does not have to perform a second, non-atomic write that
 * could leave an orphaned team behind if it failed.
 *
 * Idempotent via the (team_id, user_id) unique constraint, so the signup path's
 * own insert still succeeds as a no-op.
 *
 * `role_id` resolves to the owner's seeded admin role when one exists. Note
 * that `team_roles` is keyed by `workspace_user_id` (the owner) rather than by
 * team — a known Phase-2 limitation — which means a user's second team reuses
 * the same role rows as their first. That is correct for an owner (they are
 * admin of both) and is why nothing needs re-seeding here.
 */
create or replace function public.seed_team_owner_membership()
returns trigger language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.team_memberships (team_id, user_id, role_id)
    values (
      new.id,
      new.owner_user_id,
      (select id from public.team_roles
        where workspace_user_id = new.owner_user_id
          and name = 'מנהל מערכת'
        limit 1)
    )
    on conflict (team_id, user_id) do nothing;
  return new;
end $$;

comment on function public.seed_team_owner_membership() is
  'Guarantees teams.owner_user_id always has a team_memberships row. Without '
  'it a self-created team is invisible to member_select_teams and the creator '
  'cannot see the team they just made.';

drop trigger if exists on_team_created_seed_owner on public.teams;
create trigger on_team_created_seed_owner
  after insert on public.teams
  for each row execute function public.seed_team_owner_membership();

/* ===========================================================================
 * STEP 3 — backfill: repair any team whose owner is not a member
 * ========================================================================= */

insert into public.team_memberships (team_id, user_id, role_id)
select t.id,
       t.owner_user_id,
       (select id from public.team_roles
         where workspace_user_id = t.owner_user_id
           and name = 'מנהל מערכת'
         limit 1)
  from public.teams t
 where not exists (
   select 1 from public.team_memberships m
    where m.team_id = t.id and m.user_id = t.owner_user_id
 )
on conflict (team_id, user_id) do nothing;
