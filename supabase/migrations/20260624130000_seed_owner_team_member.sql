-- ============================================================================
-- Auto-add the workspace owner as an admin row in the legacy team_members
-- directory.
--
-- Until now, an admin opening /dashboard/users had to MANUALLY add a
-- team_members row for themselves to appear in the directory table.
-- The new Phase 1 schema (teams + team_memberships) already tracks
-- them as the owner, but the legacy UsersView reads from
-- `team_members` — so the owner was invisible in their own user list.
--
-- This migration:
--   1. Defines a security-definer helper that seeds an owner row in
--      team_members (idempotent — skips if a row with the owner's
--      email already exists in their workspace).
--   2. Backfills the helper across every existing auth user.
--   3. Chains the helper into the new-signup trigger so future
--      accounts get the row provisioned automatically.
--
-- Data source for the seeded row:
--   - full_name  ← profiles.full_name (fallback: email username part)
--   - email      ← auth.users.email
--   - phone      ← profiles.phone (defaults to empty)
--   - avatar_url ← profiles.avatar_url (defaults to empty)
--   - role_id    ← team_roles WHERE name = 'מנהל מערכת' (admin)
--   - role_name  ← 'מנהל מערכת'
--   - status     ← 'active'
--   - email_verified ← true (owner is by definition verified — they
--                          got their account by signing up + clicking
--                          the email confirmation link, OR by OAuth)
-- ============================================================================

create or replace function public.seed_owner_team_member(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email      text;
  v_full_name  text;
  v_phone      text;
  v_avatar_url text;
  v_role_id    uuid;
  v_role_name  text := 'מנהל מערכת';
begin
  -- Look up the user's auth email — the row is keyed on it.
  select email into v_email
    from auth.users
    where id = p_user_id
    limit 1;
  if v_email is null or v_email = '' then
    return;
  end if;

  -- Idempotent: skip if any row already exists for this workspace +
  -- email. Lets us re-run the backfill safely and prevents
  -- duplicates if the admin manually added themselves before this
  -- migration shipped.
  if exists (
    select 1 from public.team_members
     where workspace_user_id = p_user_id
       and lower(email) = lower(v_email)
  ) then
    return;
  end if;

  -- Pull profile data. Defaults handle the case where the profile
  -- row hasn't been created yet (rare timing edge case at signup).
  select coalesce(nullif(trim(p.full_name), ''), split_part(v_email, '@', 1)),
         coalesce(p.phone, ''),
         coalesce(p.avatar_url, '')
    into v_full_name, v_phone, v_avatar_url
    from public.profiles p
    where p.id = p_user_id
    limit 1;
  if v_full_name is null then
    v_full_name := split_part(v_email, '@', 1);
  end if;

  -- Resolve the admin role for this workspace. The
  -- seed_default_team_roles trigger inserts 'מנהל מערכת' at signup,
  -- but if for any reason it hasn't run yet we leave role_id null —
  -- the UsersView will still render the row, just without a role
  -- chip until the role is picked.
  select id into v_role_id
    from public.team_roles
    where workspace_user_id = p_user_id and name = v_role_name
    limit 1;

  insert into public.team_members (
    workspace_user_id,
    full_name,
    email,
    phone,
    avatar_url,
    role_id,
    role_name,
    status,
    email_verified
  ) values (
    p_user_id,
    v_full_name,
    v_email,
    coalesce(v_phone, ''),
    coalesce(v_avatar_url, ''),
    v_role_id,
    v_role_name,
    'active',
    true
  );
end;
$$;

-- Backfill: every existing user. Idempotent — already-seeded users
-- short-circuit on the duplicate-email check above.
do $$
declare u record;
begin
  for u in select id from auth.users loop
    perform public.seed_owner_team_member(u.id);
  end loop;
end $$;

-- New-signup hook — provision the owner row alongside the existing
-- profile / team_roles / team / membership triggers. Same pattern as
-- the other on_auth_user_created_* triggers.
create or replace function public.on_auth_user_created_owner_team_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.seed_owner_team_member(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_owner_team_member on auth.users;
create trigger on_auth_user_created_owner_team_member
  after insert on auth.users
  for each row execute function public.on_auth_user_created_owner_team_member();
