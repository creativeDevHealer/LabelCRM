-- ============================================================================
-- Per-contact child entities: tasks, processes, linked processes, quotes,
-- documents, meetings, activity log. All scoped to the owning user via RLS.
-- ============================================================================

-- Helper: every child table follows the same shape (user_id + contact_id +
-- timestamps). Policies are spelled out per-table because RLS policies can't
-- be templated in plain SQL.

-- ---------------------------------------------------------------------------
-- contact_tasks  (משימות)
-- ---------------------------------------------------------------------------
create table if not exists public.contact_tasks (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  title      text not null,
  subtitle   text not null default '',
  done       boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- contact_processes  (תהליכים)
-- ---------------------------------------------------------------------------
create table if not exists public.contact_processes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  title      text not null,
  subtitle   text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- contact_linked_processes  (תהליכים מקושרים — the chips)
-- ---------------------------------------------------------------------------
create table if not exists public.contact_linked_processes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  name       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- contact_quotes  (הצעות מחיר)
-- ---------------------------------------------------------------------------
create table if not exists public.contact_quotes (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  contact_id   uuid not null references public.contacts(id) on delete cascade,
  quote_number text not null,
  status       text not null default 'נשלח ללקוח',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- contact_documents  (מסמכים וקבצים — metadata; bytes live in Storage)
-- ---------------------------------------------------------------------------
create table if not exists public.contact_documents (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  file_name  text not null,
  file_path  text not null,
  size_bytes bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- contact_meetings  (פגישות)
-- ---------------------------------------------------------------------------
create table if not exists public.contact_meetings (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  title      text not null,
  detail     text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- contact_activities  (תיעוד ופעילות)
-- ---------------------------------------------------------------------------
create table if not exists public.contact_activities (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  contact_id  uuid not null references public.contacts(id) on delete cascade,
  author      text not null default '',
  role        text not null default '',
  body        text not null,
  occurred_at timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
create index if not exists contact_tasks_idx
  on public.contact_tasks (contact_id, created_at desc);
create index if not exists contact_processes_idx
  on public.contact_processes (contact_id, created_at desc);
create index if not exists contact_linked_processes_idx
  on public.contact_linked_processes (contact_id, created_at desc);
create index if not exists contact_quotes_idx
  on public.contact_quotes (contact_id, created_at desc);
create index if not exists contact_documents_idx
  on public.contact_documents (contact_id, created_at desc);
create index if not exists contact_meetings_idx
  on public.contact_meetings (contact_id, created_at desc);
create index if not exists contact_activities_idx
  on public.contact_activities (contact_id, occurred_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security + updated_at triggers (one block per table)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  tables text[] := array[
    'contact_tasks', 'contact_processes', 'contact_linked_processes',
    'contact_quotes', 'contact_documents', 'contact_meetings',
    'contact_activities'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I enable row level security;', t);

    execute format($f$drop policy if exists "own_select" on public.%I;$f$, t);
    execute format(
      $f$create policy "own_select" on public.%I for select
         using (auth.uid() = user_id);$f$, t);

    execute format($f$drop policy if exists "own_insert" on public.%I;$f$, t);
    execute format(
      $f$create policy "own_insert" on public.%I for insert
         with check (auth.uid() = user_id);$f$, t);

    execute format($f$drop policy if exists "own_update" on public.%I;$f$, t);
    execute format(
      $f$create policy "own_update" on public.%I for update
         using (auth.uid() = user_id) with check (auth.uid() = user_id);$f$, t);

    execute format($f$drop policy if exists "own_delete" on public.%I;$f$, t);
    execute format(
      $f$create policy "own_delete" on public.%I for delete
         using (auth.uid() = user_id);$f$, t);

    execute format(
      'drop trigger if exists on_%I_update on public.%I;', t, t);
    execute format(
      'create trigger on_%I_update before update on public.%I
       for each row execute function public.touch_updated_at();', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Storage bucket for contact documents (private). Files are keyed by
-- "<user_id>/<contact_id>/<filename>" so RLS can match the owning user from
-- the first path segment.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('contact-documents', 'contact-documents', false)
on conflict (id) do nothing;

drop policy if exists "contact docs read own" on storage.objects;
create policy "contact docs read own"
  on storage.objects for select
  using (
    bucket_id = 'contact-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "contact docs insert own" on storage.objects;
create policy "contact docs insert own"
  on storage.objects for insert
  with check (
    bucket_id = 'contact-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "contact docs delete own" on storage.objects;
create policy "contact docs delete own"
  on storage.objects for delete
  using (
    bucket_id = 'contact-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
