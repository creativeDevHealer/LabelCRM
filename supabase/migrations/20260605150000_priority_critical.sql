-- ============================================================================
-- Add 'קריטית' (critical) to the priority enums on tasks and pipeline_items.
-- The original CHECK constraints permitted only גבוהה / בינונית / נמוכה; this
-- migration drops those constraints and re-adds them with the new value as a
-- valid option. Existing rows are unaffected (they still hold one of the
-- pre-existing labels).
-- ============================================================================

alter table public.tasks
  drop constraint if exists tasks_priority_check;

alter table public.tasks
  add constraint tasks_priority_check
  check (priority in ('קריטית', 'גבוהה', 'בינונית', 'נמוכה'));

alter table public.pipeline_items
  drop constraint if exists pipeline_items_priority_check;

alter table public.pipeline_items
  add constraint pipeline_items_priority_check
  check (priority in ('קריטית', 'גבוהה', 'בינונית', 'נמוכה'));
