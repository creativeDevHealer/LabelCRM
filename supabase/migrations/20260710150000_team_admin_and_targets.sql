-- ============================================================================
-- Phase 2 follow-up — roster visibility, team-targeted API keys & FB leads.
--
--   1. Team members may READ the legacy roster (team_members) of teams they
--      belong to — mirrors the member_select_team_roles policy from
--      20260710140000. Writes stay owner-only.
--   2. api_keys gain team_id: data created/read through the public v1 API
--      flows into the team that was selected when the key was created,
--      instead of always the owner's personal team.
--   3. facebook_pages / facebook_leads gain team_id: leads land in the team
--      that was active when the page was connected. The lead processor
--      threads this team through contact dedup + pipeline lookup + inserts.
-- ============================================================================

-- 1) Roster visibility for members.
drop policy if exists "member_select_team_members" on public.team_members;
create policy "member_select_team_members" on public.team_members
  for select using (
    exists (
      select 1
        from public.teams t
        join public.team_memberships m on m.team_id = t.id
        where t.owner_user_id = team_members.workspace_user_id
          and m.user_id = auth.uid()
    )
  );

-- 2) API keys target a team. Backfill = key owner's personal team, which
--    exactly preserves the pre-change behaviour of every existing key.
alter table public.api_keys
  add column if not exists team_id uuid references public.teams(id) on delete cascade;
update public.api_keys
  set team_id = public.personal_team_id(workspace_user_id)
  where team_id is null;

-- 3) Facebook lead ingestion targets a team.
alter table public.facebook_pages
  add column if not exists team_id uuid references public.teams(id) on delete cascade;
update public.facebook_pages
  set team_id = public.personal_team_id(workspace_user_id)
  where team_id is null;

alter table public.facebook_leads
  add column if not exists team_id uuid references public.teams(id) on delete cascade;
update public.facebook_leads
  set team_id = public.personal_team_id(workspace_user_id)
  where team_id is null;
