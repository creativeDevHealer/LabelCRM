-- ============================================================================
-- Dev corrections follow-up: UTM on contacts, task entity linking, activity edit
-- ============================================================================

-- Contacts: lead type, birthday, custom fields (idempotent with earlier migration)
alter table public.contacts
  drop constraint if exists contacts_type_check;

alter table public.contacts
  add constraint contacts_type_check
  check (type in ('ליד', 'לקוח', 'ספק', 'קולגה', 'צוות'));

alter table public.contacts
  add column if not exists birthday date,
  add column if not exists custom_fields jsonb not null default '{}'::jsonb,
  add column if not exists utm jsonb not null default '{}'::jsonb;

-- Tasks: link to a contact (pipeline name kept in linked_entity text)
alter table public.tasks
  add column if not exists linked_contact_id uuid references public.contacts(id) on delete set null,
  add column if not exists linked_entity_type text not null default ''
    check (linked_entity_type in ('', 'contact', 'pipeline'));

create index if not exists tasks_linked_contact_idx
  on public.tasks (linked_contact_id)
  where linked_contact_id is not null;
