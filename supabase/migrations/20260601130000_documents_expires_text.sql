-- ============================================================================
-- documents.expires_at: allow an optional time component.
--
-- Stored as text holding either "YYYY-MM-DD" (date only) or
-- "YYYY-MM-DDTHH:MM" (date + time), matching tasks.due_date. A `timestamptz`
-- always normalizes to midnight when the user picks a date only, which loses
-- the "no time set" signal we need to render the field correctly.
-- ============================================================================

alter table public.documents
  alter column expires_at type text using expires_at::text;
