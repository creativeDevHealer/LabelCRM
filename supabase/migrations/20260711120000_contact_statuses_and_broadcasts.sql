-- ============================================================================
-- Dev Corrections §6 + §8/§9 + §10 — configurable contact statuses,
-- the broadcast state machine (WhatsApp / Email), and Facebook lead-form
-- selection.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) contact_statuses — per-team configurable pipeline for contacts (§6).
--    Each status carries a fixed system type (lifecycle category), mirroring
--    the pipeline stages' start/in_progress/on_hold/success/failure model.
-- ----------------------------------------------------------------------------

create table if not exists public.contact_statuses (
  id           uuid primary key default gen_random_uuid(),
  team_id      uuid references public.teams(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  name         text not null,
  system_type  text not null default 'in_progress'
                 check (system_type in ('start','in_progress','on_hold','success','failure')),
  /* Optional hex color for the kanban column / pill; empty = UI palette
     fallback by position. */
  color        text not null default '',
  position     int  not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (team_id, name)
);

create index if not exists contact_statuses_team_idx
  on public.contact_statuses (team_id, position);

alter table public.contact_statuses enable row level security;

-- Same team + module-permission policies as every contacts-module table.
create policy "team_select" on public.contact_statuses for select
  using (team_id in (select public.readable_team_ids('contacts')));
create policy "team_insert" on public.contact_statuses for insert
  with check (
    team_id in (select public.writable_team_ids('contacts'))
    and user_id = auth.uid()
  );
create policy "team_update" on public.contact_statuses for update
  using (team_id in (select public.writable_team_ids('contacts')))
  with check (team_id in (select public.writable_team_ids('contacts')));
create policy "team_delete" on public.contact_statuses for delete
  using (team_id in (select public.writable_team_ids('contacts')));

drop trigger if exists fill_team_id on public.contact_statuses;
create trigger fill_team_id before insert on public.contact_statuses
  for each row execute function public.fill_team_id();

drop trigger if exists on_contact_statuses_update on public.contact_statuses;
create trigger on_contact_statuses_update
  before update on public.contact_statuses
  for each row execute function public.touch_updated_at();

-- Seed the historical hardcoded list for a team. Idempotent (unique name).
create or replace function public.seed_contact_statuses(p_team_id uuid, p_user_id uuid)
returns void language plpgsql security definer
set search_path = public
as $$
begin
  insert into public.contact_statuses (team_id, user_id, name, system_type, position)
  values
    (p_team_id, p_user_id, 'חדש',            'start',       0),
    (p_team_id, p_user_id, 'בטיפול',         'in_progress', 1),
    (p_team_id, p_user_id, 'פעיל',           'success',     2),
    (p_team_id, p_user_id, 'חוסר רלוונטיות', 'on_hold',     3),
    (p_team_id, p_user_id, 'אבוד',           'failure',     4),
    (p_team_id, p_user_id, 'ללא הצלחה',      'failure',     5)
  on conflict (team_id, name) do nothing;
end;
$$;

-- Backfill every existing team, then absorb any custom status strings that
-- already live on that team's contacts so no kanban card loses its column.
do $$
declare t record;
begin
  for t in select id, owner_user_id from public.teams loop
    perform public.seed_contact_statuses(t.id, t.owner_user_id);
    insert into public.contact_statuses (team_id, user_id, name, system_type, position)
      select distinct c.team_id, t.owner_user_id, trim(c.status), 'in_progress', 90
        from public.contacts c
        where c.team_id = t.id
          and nullif(trim(c.status), '') is not null
      on conflict (team_id, name) do nothing;
  end loop;
end $$;

-- New teams start with the default set.
create or replace function public.on_team_created_seed_contact_statuses()
returns trigger language plpgsql security definer
set search_path = public
as $$
begin
  perform public.seed_contact_statuses(new.id, new.owner_user_id);
  return new;
end;
$$;

drop trigger if exists on_team_created_contact_statuses on public.teams;
create trigger on_team_created_contact_statuses
  after insert on public.teams
  for each row execute function public.on_team_created_seed_contact_statuses();

-- ----------------------------------------------------------------------------
-- 2) broadcasts — WhatsApp/Email bulk-send state machine (§8/§9).
--    A cron worker sends one batch per due broadcast per tick; the row IS
--    the job state (progress, next wake-up, terminal status).
-- ----------------------------------------------------------------------------

create table if not exists public.broadcasts (
  id                   uuid primary key default gen_random_uuid(),
  team_id              uuid references public.teams(id) on delete cascade,
  user_id              uuid not null references auth.users(id) on delete cascade,
  channel              text not null check (channel in ('whatsapp','email')),
  subject              text not null default '',
  message              text not null default '',
  is_html              boolean not null default false,
  /* Snapshot of recipients at send time:
     [{ "id": uuid, "name": text, "phone": text, "email": text }, ...] */
  recipients           jsonb not null default '[]'::jsonb,
  batch_size           int not null default 20 check (batch_size > 0),
  batch_delay_seconds  int not null default 120 check (batch_delay_seconds >= 0),
  status               text not null default 'running'
                         check (status in ('running','completed','stopped','failed')),
  total_count          int not null default 0,
  sent_count           int not null default 0,
  failed_count         int not null default 0,
  /* Worker wake-up: the next moment a batch may be sent. */
  next_batch_at        timestamptz not null default now(),
  last_error           text,
  stopped_at           timestamptz,
  completed_at         timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index if not exists broadcasts_worker_idx
  on public.broadcasts (status, next_batch_at);
create index if not exists broadcasts_team_idx
  on public.broadcasts (team_id, created_at desc);

-- §8.11 — at most ONE running broadcast per team per channel.
create unique index if not exists broadcasts_one_running_per_channel
  on public.broadcasts (team_id, channel)
  where status = 'running';

alter table public.broadcasts enable row level security;

create policy "team_select" on public.broadcasts for select
  using (team_id in (select public.readable_team_ids('contacts')));
create policy "team_insert" on public.broadcasts for insert
  with check (
    team_id in (select public.writable_team_ids('contacts'))
    and user_id = auth.uid()
  );
create policy "team_update" on public.broadcasts for update
  using (team_id in (select public.writable_team_ids('contacts')))
  with check (team_id in (select public.writable_team_ids('contacts')));
create policy "team_delete" on public.broadcasts for delete
  using (team_id in (select public.writable_team_ids('contacts')));

drop trigger if exists fill_team_id on public.broadcasts;
create trigger fill_team_id before insert on public.broadcasts
  for each row execute function public.fill_team_id();

drop trigger if exists on_broadcasts_update on public.broadcasts;
create trigger on_broadcasts_update
  before update on public.broadcasts
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 3) Facebook lead-form selection (§10) — null = sync every form (legacy
--    behaviour); an array of form ids = only those forms create leads.
-- ----------------------------------------------------------------------------

alter table public.facebook_pages
  add column if not exists selected_form_ids jsonb;
