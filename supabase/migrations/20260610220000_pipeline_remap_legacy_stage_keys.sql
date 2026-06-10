-- ============================================================================
-- Spec 5.3 follow-up — remap legacy stage keys on existing pipeline_items.
--
-- BUG (audit finding):
--   The new DEFAULT_PIPELINE_STAGES keys are:
--     new_lead, follow_up, no_answer, proposal, negotiation,
--     closed_won, closed_lost
--   But pipeline_items rows created before spec 5.3 still carry the
--   OLD default stage keys:
--     new, follow_up, quote, close
--   Result: items whose stage_key is `'new'` / `'quote'` / `'close'`
--   point at a stage that no longer exists in `pipeline.stages` for
--   pipelines using the new defaults — the UI renders the raw key
--   (`"new"`, `"quote"`, etc.) instead of the user-friendly label.
--
-- FIX:
--   For each pipeline:
--     1. Walk its `stages` array.
--     2. If no stage exists with the legacy key, find the first stage
--        with a matching lifecycle type and use ITS key.
--        - 'new'   → first stage of type='start'   (fallback: stages[0])
--        - 'quote' → first stage of type='process' (fallback: stages[0])
--        - 'close' → first stage of type='success' (fallback: stages[0])
--     3. Update the pipeline_items where stage_key matches the legacy
--        key and the pipeline doesn't carry that key anymore.
--
-- Safe to re-run: items whose pipeline already has the new key match
-- one of the cases below are already updated; the WHERE clause
-- prevents re-touching them.
-- ============================================================================

-- Step 1 — remap stage_key='new' → start-type stage in the pipeline.
update public.pipeline_items pi
set stage_key = coalesce(
  (
    select s->>'key'
    from public.pipelines p,
         jsonb_array_elements(p.stages) s
    where p.id = pi.pipeline_id
      and s->>'type' = 'start'
    limit 1
  ),
  (
    select p.stages->0->>'key'
    from public.pipelines p
    where p.id = pi.pipeline_id
  ),
  pi.stage_key
)
where pi.stage_key = 'new'
  and not exists (
    select 1
    from public.pipelines p,
         jsonb_array_elements(p.stages) s
    where p.id = pi.pipeline_id
      and s->>'key' = 'new'
  );

-- Step 2 — remap stage_key='quote' → first process-type stage.
update public.pipeline_items pi
set stage_key = coalesce(
  (
    select s->>'key'
    from public.pipelines p,
         jsonb_array_elements(p.stages) s
    where p.id = pi.pipeline_id
      and s->>'type' = 'process'
    limit 1
  ),
  (
    select p.stages->0->>'key'
    from public.pipelines p
    where p.id = pi.pipeline_id
  ),
  pi.stage_key
)
where pi.stage_key = 'quote'
  and not exists (
    select 1
    from public.pipelines p,
         jsonb_array_elements(p.stages) s
    where p.id = pi.pipeline_id
      and s->>'key' = 'quote'
  );

-- Step 3 — remap stage_key='close' → first success-type stage.
update public.pipeline_items pi
set stage_key = coalesce(
  (
    select s->>'key'
    from public.pipelines p,
         jsonb_array_elements(p.stages) s
    where p.id = pi.pipeline_id
      and s->>'type' = 'success'
    limit 1
  ),
  (
    select p.stages->0->>'key'
    from public.pipelines p
    where p.id = pi.pipeline_id
  ),
  pi.stage_key
)
where pi.stage_key = 'close'
  and not exists (
    select 1
    from public.pipelines p,
         jsonb_array_elements(p.stages) s
    where p.id = pi.pipeline_id
      and s->>'key' = 'close'
  );
