-- ============================================================================
-- Activity log — let teammates see each other's sign-in rows.
--
-- Phase 1 stored rows per user but SELECT was own-only, so the Security tab
-- (which promises team-wide audit) stayed empty for everyone except their
-- own last sign-in. Expand read access to users who share a team_memberships
-- row with the actor.
-- ============================================================================

drop policy if exists "own_select_activity_log" on public.activity_log;
create policy "team_select_activity_log" on public.activity_log
  for select using (
    auth.uid() = workspace_user_id
    or exists (
      select 1
      from public.team_memberships mine
      join public.team_memberships theirs
        on mine.team_id = theirs.team_id
      where mine.user_id = auth.uid()
        and theirs.user_id = activity_log.workspace_user_id
    )
  );
