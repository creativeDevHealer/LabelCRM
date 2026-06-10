-- ============================================================================
-- Spec 5.3 follow-up — repair the trigger function that broke when the
-- previous migration (20260610180000) dropped `pipeline_items.status_key`.
--
-- The active trigger `on_pipeline_items_stage_change` calls
-- `public.bump_pipeline_item_status_change()`. That function (last
-- rewritten in 20260605160000) still referenced `new.status_key` and
-- `new.last_status_change_at`, both of which 20260610180000 removed.
-- Result: every UPDATE on pipeline_items raised
--   ERROR: column "status_key" does not exist
-- and silently bricked the kanban drag, drawer edits, etc.
--
-- This migration CREATE OR REPLACEs the function so it only watches
-- `stage_key` → `last_stage_change_at`. Idempotent and safe to re-run.
-- ============================================================================

create or replace function public.bump_pipeline_item_status_change()
returns trigger
language plpgsql
as $$
begin
  if new.stage_key is distinct from old.stage_key then
    new.last_stage_change_at := now();
  end if;
  return new;
end;
$$;

-- Defensive: drop the orphan function created (but never wired) by
-- 20260610180000. If 20260610180000 hasn't been applied yet this is a
-- no-op.
drop function if exists public.touch_last_status_change() cascade;

-- Also clean up the old index that 20260610180000 tried to drop with
-- the wrong name. The actual index from 20260603120000 was
-- `pipeline_items_status_idx`. The CASCADE on the column drop already
-- removes it post-Postgres-15, but this makes intent explicit.
drop index if exists public.pipeline_items_status_idx;
