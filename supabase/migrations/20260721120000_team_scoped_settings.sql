-- ============================================================================
-- Team-scoped system settings — business identity follows the team.
--
-- Before this migration the business identity was split across three
-- independent stores that were never kept in sync:
--
--   profiles.company_name        <- written by onboarding (required field)
--   teams.name                   <- copied ONCE from profiles at signup
--   system_settings.company_name <- written by the General settings page,
--                                   never seeded, so it rendered blank
--
-- The result: the team switcher showed the onboarding value while General
-- settings showed an empty box, and editing either one never reached the
-- other. `system_settings` was also keyed by `workspace_user_id`, so a user
-- who owned two teams had ONE shared settings row — no per-team logo was
-- possible at all.
--
-- After this migration:
--   - system_settings is keyed per TEAM (one row per team, id PK)
--   - every existing team gets a row, seeded from the owner's profile
--   - company_name is the single source of truth for the business name;
--     a trigger mirrors it onto teams.name on every write
--   - logo_url is per-team, so the switcher can render it
-- ============================================================================

-- ----------------------------------------------------------------------------
-- STEP 1 — re-key the table: surrogate id PK, team_id unique.
--
-- `workspace_user_id` is kept (it records which auth user owns the row, and
-- the existing owner-only write policies key off it) but is no longer the
-- primary key, because one owner may now have several teams.
-- ----------------------------------------------------------------------------
alter table public.system_settings
  add column if not exists id uuid not null default gen_random_uuid();

alter table public.system_settings
  add column if not exists team_id uuid references public.teams(id) on delete cascade;

do $$
begin
  -- Swap the primary key over to `id`. Guarded so re-running is a no-op.
  if exists (
    select 1 from pg_constraint
     where conname = 'system_settings_pkey'
       and conrelid = 'public.system_settings'::regclass
       and pg_get_constraintdef(oid) like '%(workspace_user_id)%'
  ) then
    alter table public.system_settings drop constraint system_settings_pkey;
    alter table public.system_settings add primary key (id);
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- STEP 2 — backfill.
-- ----------------------------------------------------------------------------

-- 2a. Existing rows belong to their owner's personal (earliest owned) team.
update public.system_settings
   set team_id = public.personal_team_id(workspace_user_id)
 where team_id is null;

-- 2b. Drop any row we still could not attach to a team (orphaned owner).
--     Nothing reads these — the DAL is team-keyed from here on.
delete from public.system_settings where team_id is null;

-- 2c. Every team without a settings row gets one, seeded from the owner's
--     profile so General settings opens pre-filled instead of blank.
insert into public.system_settings (workspace_user_id, team_id, company_name)
select t.owner_user_id,
       t.id,
       coalesce(nullif(trim(p.company_name), ''), nullif(trim(t.name), ''), '')
  from public.teams t
  left join public.profiles p on p.id = t.owner_user_id
 where not exists (
   select 1 from public.system_settings s where s.team_id = t.id
 );

-- 2d. Rows that predate this migration may still have a blank company_name
--     (the settings page was never opened). Seed from the profile, then the
--     team name, so the field is never empty when a real value exists.
update public.system_settings s
   set company_name = coalesce(
         nullif(trim(p.company_name), ''),
         nullif(trim(t.name), ''),
         ''
       )
  from public.teams t
  left join public.profiles p on p.id = t.owner_user_id
 where s.team_id = t.id
   and trim(s.company_name) = '';

-- 2e. Reconcile the drift that already exists: where settings carries a real
--     business name, it wins and the team name is corrected to match.
update public.teams t
   set name = trim(s.company_name)
  from public.system_settings s
 where s.team_id = t.id
   and trim(s.company_name) <> ''
   and t.name is distinct from trim(s.company_name);

-- Now that every team has exactly one row, enforce it.
alter table public.system_settings
  alter column team_id set not null;

create unique index if not exists system_settings_team_id_key
  on public.system_settings (team_id);

-- ----------------------------------------------------------------------------
-- STEP 3 — keep teams.name in step with the business name.
--
-- Implemented as a trigger rather than in the DAL so that EVERY write path
-- (settings page, service-role scripts, future admin tooling) stays
-- consistent. security definer because the editing user may not hold an
-- update grant on `teams` under RLS.
-- ----------------------------------------------------------------------------
create or replace function public.sync_team_name_from_settings()
returns trigger language plpgsql security definer
set search_path = public
as $$
begin
  -- Blank company name means "not set" — leave the existing team name alone
  -- rather than blanking the switcher.
  if new.team_id is not null and coalesce(trim(new.company_name), '') <> '' then
    update public.teams
       set name = trim(new.company_name)
     where id = new.team_id
       and name is distinct from trim(new.company_name);
  end if;
  return new;
end $$;

drop trigger if exists on_system_settings_sync_team_name on public.system_settings;
create trigger on_system_settings_sync_team_name
  after insert or update of company_name, team_id on public.system_settings
  for each row execute function public.sync_team_name_from_settings();

-- ----------------------------------------------------------------------------
-- STEP 4 — RLS.
--
-- Reads become team-wide: any member of the team may read the business
-- identity (they need the logo + company name for documents and the
-- switcher). Writes stay owner-only, matching the pre-migration behaviour —
-- widening them to role-based edit is a separate decision.
-- ----------------------------------------------------------------------------
drop policy if exists "own_select_system_settings" on public.system_settings;
drop policy if exists "team_select_system_settings" on public.system_settings;
create policy "team_select_system_settings" on public.system_settings
  for select using (team_id in (select public.readable_team_ids('settings')));

drop policy if exists "own_insert_system_settings" on public.system_settings;
create policy "own_insert_system_settings" on public.system_settings
  for insert with check (
    auth.uid() = workspace_user_id
    and team_id in (select public.readable_team_ids('settings'))
  );

drop policy if exists "own_update_system_settings" on public.system_settings;
create policy "own_update_system_settings" on public.system_settings
  for update using (auth.uid() = workspace_user_id)
  with check (auth.uid() = workspace_user_id);

-- ----------------------------------------------------------------------------
-- STEP 5 — new teams get a settings row automatically.
--
-- Without this, a team created after this migration would fall back to the
-- blank-defaults path this migration exists to eliminate.
-- ----------------------------------------------------------------------------
create or replace function public.seed_team_system_settings()
returns trigger language plpgsql security definer
set search_path = public
as $$
declare
  v_company text;
begin
  select coalesce(nullif(trim(p.company_name), ''), nullif(trim(new.name), ''), '')
    into v_company
    from public.profiles p
   where p.id = new.owner_user_id
   limit 1;

  insert into public.system_settings (workspace_user_id, team_id, company_name)
    values (new.owner_user_id, new.id, coalesce(v_company, ''))
    on conflict (team_id) do nothing;
  return new;
end $$;

drop trigger if exists on_team_created_seed_settings on public.teams;
create trigger on_team_created_seed_settings
  after insert on public.teams
  for each row execute function public.seed_team_system_settings();
