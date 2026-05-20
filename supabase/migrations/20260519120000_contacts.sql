-- ============================================================================
-- contacts table: per-user CRM contacts
-- Run this in the Supabase SQL editor (or via the CLI) to apply.
-- ============================================================================

create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,

  full_name        text not null,
  company          text not null default '',
  type             text not null default 'לקוח'
                     check (type in ('לקוח', 'צוות', 'ספק', 'קולגה')),
  email            text not null default '',
  phone            text not null default '',
  status           text not null default 'חדש'
                     check (status in ('חדש', 'בטיפול', 'אבוד', 'פעיל',
                                       'ללא הצלחה', 'חוסר רלוונטיות')),
  linked_processes text not null default '-',
  has_whatsapp     boolean not null default false,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists contacts_user_id_idx
  on public.contacts (user_id, created_at desc);

-- ----------------------------------------------------------------------------
-- Row Level Security — a user only ever sees / mutates their own contacts.
-- ----------------------------------------------------------------------------

alter table public.contacts enable row level security;

drop policy if exists "Users can view own contacts" on public.contacts;
create policy "Users can view own contacts"
  on public.contacts
  for select
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own contacts" on public.contacts;
create policy "Users can insert own contacts"
  on public.contacts
  for insert
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own contacts" on public.contacts;
create policy "Users can update own contacts"
  on public.contacts
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own contacts" on public.contacts;
create policy "Users can delete own contacts"
  on public.contacts
  for delete
  using (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- Keep updated_at fresh on every UPDATE
-- (public.touch_updated_at() is created by the profiles migration)
-- ----------------------------------------------------------------------------

drop trigger if exists on_contacts_update on public.contacts;
create trigger on_contacts_update
  before update on public.contacts
  for each row execute function public.touch_updated_at();
