-- ============================================================================
-- Track stage changes separately from status changes on pipeline_items.
-- Previously `last_status_change_at` was bumped for either, conflating the
-- two timestamps. This migration adds a dedicated `last_stage_change_at`
-- column and splits the trigger so each timestamp moves independently.
-- Existing rows are back-filled with the current value of
-- last_status_change_at so neither column is null on legacy data.
-- ============================================================================

alter table public.pipeline_items
  add column if not exists last_stage_change_at timestamptz;

update public.pipeline_items
  set last_stage_change_at = last_status_change_at
  where last_stage_change_at is null;

alter table public.pipeline_items
  alter column last_stage_change_at set default now(),
  alter column last_stage_change_at set not null;

-- Replace the combined trigger with two independent guards.
create or replace function public.bump_pipeline_item_status_change()
returns trigger language plpgsql as $$
begin
  if new.stage_key is distinct from old.stage_key then
    new.last_stage_change_at := now();
  end if;
  if new.status_key is distinct from old.status_key then
    new.last_status_change_at := now();
  end if;
  return new;
end;
$$;
