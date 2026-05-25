-- Address, fax, and bank details for the Create Contact form.
alter table public.contacts
  add column if not exists extended_info jsonb not null default '{}'::jsonb;
