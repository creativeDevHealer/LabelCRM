-- ============================================================================
-- Phase 1 fix-up #2 — recursive-RLS workaround.
--
-- The Phase 1 schema put a cross-table EXISTS subquery into the `teams`
-- SELECT policy (it checks `team_memberships`), and the
-- `team_memberships` SELECT policy was ALSO an EXISTS subquery into
-- `team_memberships` (to let teammates see each other's memberships).
-- That self-reference creates a recursive RLS evaluation: when Postgres
-- runs the inner subquery, it re-applies the same policy, and depending
-- on the planner state it can either error out with "infinite recursion
-- detected in policy" or silently return zero rows.
--
-- Standard fix is a `security definer` helper that does the membership
-- lookup with RLS bypassed for that single, narrow read. The policies
-- then call the helper instead of doing their own EXISTS subquery —
-- breaking the recursion because the helper isn't subject to the policy
-- it's used inside.
--
-- This migration:
--   1. Adds `user_is_team_member(team_id)` — security definer helper.
--   2. Rewrites every cross-table policy to use the helper.
--   3. Reduces the `team_memberships` SELECT policy to just self-select
--      (simpler, no recursion), and adds a separate owner-can-see-all
--      policy. Teammates that need to see each other go through the
--      `listTeamRosterAction` server action which already runs as the
--      caller and joins the data server-side.
-- ============================================================================

-- Helper: am I a member of the given team? Runs as the function owner,
-- which bypasses RLS — so it can read `team_memberships` directly
-- without triggering the policy on that table.
create or replace function public.user_is_team_member(p_team_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.team_memberships
    where team_id = p_team_id and user_id = auth.uid()
  );
$$;

-- Same idea: am I the owner of the team?
create or replace function public.user_owns_team(p_team_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.teams
    where id = p_team_id and owner_user_id = auth.uid()
  );
$$;

-- ----------------------------------------------------------------------------
-- Re-bind the `teams` SELECT policy to the helper.
-- ----------------------------------------------------------------------------
drop policy if exists "member_select_teams" on public.teams;
create policy "member_select_teams" on public.teams
  for select using (public.user_is_team_member(id));

-- ----------------------------------------------------------------------------
-- Replace the recursive `team_memberships` SELECT policy. The fix is
-- a single policy that calls the security-definer helper — the helper
-- bypasses RLS internally, so no recursion. The helper returns true
-- whenever the caller is a member of the team that owns the row, which
-- covers both "see myself" and "see my teammates" without needing
-- separate policies.
-- ----------------------------------------------------------------------------
drop policy if exists "self_or_teammate_select_memberships" on public.team_memberships;
drop policy if exists "self_select_memberships" on public.team_memberships;
drop policy if exists "owner_select_memberships" on public.team_memberships;
-- Also drop the NEW name in case a prior partial push already created
-- it — Postgres has no `create policy if not exists`, so re-runs blow
-- up without this defensive drop.
drop policy if exists "team_member_select_memberships" on public.team_memberships;

create policy "team_member_select_memberships" on public.team_memberships
  for select using (public.user_is_team_member(team_id));

-- (Insert/update/delete policies on team_memberships were not
-- recursive — they stay as-is.)

-- ----------------------------------------------------------------------------
-- Replace the `team_invitations` SELECT policy similarly.
-- ----------------------------------------------------------------------------
drop policy if exists "member_select_invitations" on public.team_invitations;
create policy "member_select_invitations" on public.team_invitations
  for select using (public.user_is_team_member(team_id));

drop policy if exists "owner_insert_invitations" on public.team_invitations;
create policy "owner_insert_invitations" on public.team_invitations
  for insert with check (
    invited_by = auth.uid()
    and public.user_owns_team(team_id)
  );

drop policy if exists "owner_update_invitations" on public.team_invitations;
create policy "owner_update_invitations" on public.team_invitations
  for update using (public.user_owns_team(team_id));

drop policy if exists "owner_delete_invitations" on public.team_invitations;
create policy "owner_delete_invitations" on public.team_invitations
  for delete using (public.user_owns_team(team_id));

-- Owner-update / owner-delete policies on team_memberships likewise
-- use the helper instead of an inline EXISTS so the planner doesn't
-- have to walk a cross-table policy chain.
drop policy if exists "owner_update_memberships" on public.team_memberships;
create policy "owner_update_memberships" on public.team_memberships
  for update using (public.user_owns_team(team_id));

drop policy if exists "owner_or_self_delete_memberships" on public.team_memberships;
create policy "owner_or_self_delete_memberships" on public.team_memberships
  for delete using (
    user_id = auth.uid() or public.user_owns_team(team_id)
  );
