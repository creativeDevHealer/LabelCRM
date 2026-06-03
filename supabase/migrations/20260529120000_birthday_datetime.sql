-- ============================================================================
-- contacts.birthday: allow an optional time component.
--
-- Stored as text holding either "YYYY-MM-DD" (date only) or
-- "YYYY-MM-DDTHH:MM" (date + time), matching how custom date fields are kept.
-- A `date` column truncates the time; a `timestamp` can't distinguish a
-- date-only birthday from midnight and would shift across time zones — so text
-- is the cleanest fit here.
-- ============================================================================

alter table public.contacts
  alter column birthday type text using birthday::text;
