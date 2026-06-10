-- ============================================================================
-- Spec 5.3 — Status / Stage Refactor.
--
-- The legacy model had TWO parallel concepts on every pipeline item:
--   - `stage_key` (kanban column the item sits in)
--   - `status_key` (a second, independent label users had to also set)
-- The spec calls this confusing and asks us to drop the standalone
-- Status system entirely. Kanban columns ARE the statuses; each one
-- already carries a lifecycle category (`stage.type`).
--
-- Migration does FOUR things:
--   1. Promote any UNIQUE custom statuses (that aren't already
--      represented in stages by label) into new stages so the user
--      doesn't lose their custom labels.
--   2. Drop the `pipeline_items.status_key` column and its trigger
--      condition + index.
--   3. Drop the `pipelines.statuses` jsonb column.
--   4. Rewrite the `last_status_change_at` trigger so it only fires
--      on stage_key changes (the only real "status change" left).
-- ============================================================================

-- Step 1 — Promote unique custom statuses to stages.
-- For each pipeline, look at its `statuses` array and append any
-- whose `label` is NOT already present in `stages` as a new stage
-- with type='process' (in_progress lifecycle). New stages get a
-- random color from the same palette stages use.
update public.pipelines p
set stages = (
  select jsonb_agg(s)
  from (
    -- Existing stages, unchanged.
    select s
    from jsonb_array_elements(p.stages) as s
    union all
    -- Statuses-as-stages: only those whose label doesn't appear in
    -- the existing stages list.
    select jsonb_build_object(
      'key',   coalesce(status->>'key', 'promoted_' || floor(random() * 100000)::text),
      'label', status->>'label',
      'type',  'process',
      'color', coalesce(status->>'color', '#A6E22D')
    ) as s
    from jsonb_array_elements(p.statuses) as status
    where status->>'label' is not null
      and status->>'label' <> ''
      and not exists (
        select 1
        from jsonb_array_elements(p.stages) as existing
        where lower(trim(existing->>'label')) = lower(trim(status->>'label'))
      )
  ) merged
)
where p.statuses is not null
  and jsonb_typeof(p.statuses) = 'array'
  and jsonb_array_length(p.statuses) > 0;

-- Step 2 — Rewrite the touch_last_status_change trigger so it fires
-- only on stage_key changes. The old version also watched
-- status_key, which won't exist after the next step.
create or replace function public.touch_last_status_change()
returns trigger
language plpgsql
as $$
begin
  if new.stage_key is distinct from old.stage_key then
    new.last_status_change_at = now();
  end if;
  return new;
end;
$$;

-- Step 3 — Drop the `status_key` index + column. The trigger keeps
-- working because we rewrote it above.
drop index if exists public.pipeline_items_pipeline_status_idx;
alter table public.pipeline_items drop column if exists status_key;

-- Step 4 — Drop the `statuses` column on pipelines.
alter table public.pipelines drop column if exists statuses;

comment on column public.pipeline_items.stage_key is
  'Spec 5.3 — the only "status" concept now. Kanban column AND lifecycle classifier. See `pipelines.stages[].type`.';
