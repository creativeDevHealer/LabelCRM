-- ============================================================================
-- Contact groups / segments — reusable recipient groups for broadcasts.
--
-- A group is either:
--   * static  — an explicit, hand-curated membership list
--                (contact_group_members rows), e.g. "Walkers".
--   * dynamic — a saved rule over contact type/status resolved at read time
--                (filter jsonb), e.g. "all leads" = { "types": ["ליד"] }.
--
-- Both kinds resolve server-side to a concrete contact list, which the
-- broadcast recipient step materializes into a broadcasts.recipients snapshot.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) contact_groups — the group definitions (per team).
-- ----------------------------------------------------------------------------

create table if not exists public.contact_groups (
  id          uuid primary key default gen_random_uuid(),
  team_id     uuid references public.teams(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  name        text not null,
  kind        text not null default 'static'
                check (kind in ('static','dynamic')),
  /* Optional hex color for the group pill; empty = UI palette fallback. */
  color       text not null default '',
  /* Dynamic rule. Ignored for static groups. Shape:
       { "types": text[], "statuses": text[] }
     A contact matches when (types empty OR contact.type = any(types))
     AND (statuses empty OR contact.status = any(statuses)). */
  filter      jsonb not null default '{}'::jsonb,
  position    int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (team_id, name)
);

create index if not exists contact_groups_team_idx
  on public.contact_groups (team_id, position);

alter table public.contact_groups enable row level security;

-- Same team + module-permission policies as every contacts-module table.
create policy "team_select" on public.contact_groups for select
  using (team_id in (select public.readable_team_ids('contacts')));
create policy "team_insert" on public.contact_groups for insert
  with check (
    team_id in (select public.writable_team_ids('contacts'))
    and user_id = auth.uid()
  );
create policy "team_update" on public.contact_groups for update
  using (team_id in (select public.writable_team_ids('contacts')))
  with check (team_id in (select public.writable_team_ids('contacts')));
create policy "team_delete" on public.contact_groups for delete
  using (team_id in (select public.writable_team_ids('contacts')));

drop trigger if exists fill_team_id on public.contact_groups;
create trigger fill_team_id before insert on public.contact_groups
  for each row execute function public.fill_team_id();

drop trigger if exists on_contact_groups_update on public.contact_groups;
create trigger on_contact_groups_update
  before update on public.contact_groups
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 2) contact_group_members — static membership (group_id ↔ contact_id).
--    Dynamic groups keep no rows here; their membership is computed.
-- ----------------------------------------------------------------------------

create table if not exists public.contact_group_members (
  group_id    uuid not null references public.contact_groups(id) on delete cascade,
  contact_id  uuid not null references public.contacts(id) on delete cascade,
  team_id     uuid references public.teams(id) on delete cascade,
  added_at    timestamptz not null default now(),
  primary key (group_id, contact_id)
);

create index if not exists contact_group_members_contact_idx
  on public.contact_group_members (contact_id);

alter table public.contact_group_members enable row level security;

create policy "team_select" on public.contact_group_members for select
  using (team_id in (select public.readable_team_ids('contacts')));
create policy "team_insert" on public.contact_group_members for insert
  with check (team_id in (select public.writable_team_ids('contacts')));
create policy "team_delete" on public.contact_group_members for delete
  using (team_id in (select public.writable_team_ids('contacts')));

drop trigger if exists fill_team_id on public.contact_group_members;
create trigger fill_team_id before insert on public.contact_group_members
  for each row execute function public.fill_team_id();
