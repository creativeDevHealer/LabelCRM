-- ============================================================================
-- Contacts corrections (dev punch-list, 2026-05-22):
--   - Allow 'ליד' (lead) as a contact type
--   - Add birthday (DATE) field
--   - Add custom_fields (JSONB) for user-defined columns
-- ============================================================================

alter table public.contacts
  drop constraint if exists contacts_type_check;

alter table public.contacts
  add constraint contacts_type_check
  check (type in ('ליד', 'לקוח', 'ספק', 'קולגה', 'צוות'));

alter table public.contacts
  add column if not exists birthday date,
  add column if not exists custom_fields jsonb not null default '{}'::jsonb;
