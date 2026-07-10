-- Fix: the team switcher shows the literal placeholder "Team" for every
-- personal team.
--
-- The signup trigger (`on_auth_user_created_provision_team`) fires before
-- the user's profile row exists, so it always names the personal team
-- 'Team' — and nothing ever renamed it once the profile (company_name /
-- full_name, captured during onboarding) became available.
--
-- Two-part fix:
--   1. A profiles trigger renames the owner's team as soon as a usable
--      name lands on the profile — but ONLY while the team still carries
--      the 'Team' placeholder, so a manual rename is never overwritten.
--   2. A one-time backfill repairs existing placeholder-named teams.

-- 1) Keep the default team name in sync with the profile.
create or replace function public.sync_default_team_name()
returns trigger language plpgsql security definer
set search_path = public
as $$
declare
  v_name text;
begin
  v_name := coalesce(
    nullif(trim(new.company_name), ''),
    nullif(trim(new.full_name), '')
  );
  if v_name is not null then
    update public.teams
      set name = v_name
      where owner_user_id = new.id
        and name = 'Team';
  end if;
  return new;
end;
$$;

drop trigger if exists on_profile_sync_team_name on public.profiles;
create trigger on_profile_sync_team_name
  after insert or update of company_name, full_name on public.profiles
  for each row execute function public.sync_default_team_name();

-- 2) Backfill teams that are still stuck on the placeholder.
update public.teams t
set name = coalesce(
      nullif(trim(p.company_name), ''),
      nullif(trim(p.full_name), ''),
      t.name
    )
from public.profiles p
where p.id = t.owner_user_id
  and t.name = 'Team';
