-- ============================================================================
-- tasks.due_date: allow an optional time component.
--
-- Stored as text holding either "YYYY-MM-DD" (date only) or
-- "YYYY-MM-DDTHH:MM" (date + time), matching contacts.birthday and custom date
-- fields. A `date` column truncates the time; text preserves whichever the user
-- entered.
-- ============================================================================

alter table public.tasks
  alter column due_date type text using due_date::text;
