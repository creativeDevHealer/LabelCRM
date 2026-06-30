-- ============================================================================
-- Activity log — add the missing INSERT policy.
--
-- The table was created in 20260608120000 with only a SELECT policy, on
-- the assumption that writes would go through a service-role server-side
-- helper. That helper was never built, so the table stayed empty and the
-- SecurityTab grid kept rendering "אין רישומי פעילות עדיין".
--
-- Phase 1 — allow authenticated users to write their OWN rows (rows where
-- workspace_user_id = auth.uid()). The signin/signout server actions are
-- the only callers; they always write the current user's id, so this is
-- safe under RLS without ever needing the service role.
-- ============================================================================

drop policy if exists "own_insert_activity_log" on public.activity_log;
create policy "own_insert_activity_log" on public.activity_log
  for insert with check (auth.uid() = workspace_user_id);
