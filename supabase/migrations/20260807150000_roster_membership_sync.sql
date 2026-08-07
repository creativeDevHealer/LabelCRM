-- ============================================================================
-- Make the User Management page actually govern access.
--
-- Access is decided entirely by `team_memberships.role_id`:
--
--   readable_team_ids(module) / writable_team_ids(module)
--     → join team_memberships m → team_roles r
--     → r.module_permissions ->> module
--
-- but the User Management page reads and writes `team_members` — a different
-- table. `team_memberships.role_id` is stamped once, when the invitation is
-- accepted, and nothing has ever changed it since.
--
-- So demoting somebody from System Manager to Sales Manager updated the row
-- the admin was looking at and left their real permissions untouched: they
-- kept the role they were invited with. Likewise deleting or deactivating a
-- roster row removed them from the page while their membership — and their
-- access — survived.
--
-- These triggers make the roster authoritative: a role change propagates to
-- the membership, and losing your roster row (by deletion or deactivation)
-- ends the membership that grants access.
--
-- Depends on `team_members.user_id`, added in 20260807130000.
-- ============================================================================

/* -------------------------------------------------------------------------- */
/* Resolve which account a roster row refers to                               */
/* -------------------------------------------------------------------------- */

-- Rows created before user_id existed are matched by email instead, so the
-- sync also covers members who were never linked to an account.
create or replace function public.roster_row_user_id(
  p_user_id uuid,
  p_email text
)
returns uuid
language sql stable
security definer
set search_path = public
as $$
  select coalesce(
    p_user_id,
    (select u.id from auth.users u
      where p_email <> '' and lower(u.email) = lower(p_email)
      limit 1)
  )
$$;

/* -------------------------------------------------------------------------- */
/* Role / status changes propagate to the membership                          */
/* -------------------------------------------------------------------------- */

create or replace function public.sync_membership_from_roster()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  v_user := public.roster_row_user_id(new.user_id, new.email);
  if v_user is null then
    return new;
  end if;

  -- Never let a sync touch the owner's own membership: they own the
  -- workspace, and a stray roster edit must not be able to lock them out.
  if exists (
    select 1 from public.teams t
     where t.owner_user_id = new.workspace_user_id
       and t.owner_user_id = v_user
  ) then
    return new;
  end if;

  if new.role_id is distinct from old.role_id then
    update public.team_memberships m
       set role_id = new.role_id
      from public.teams t
     where t.id = m.team_id
       and t.owner_user_id = new.workspace_user_id
       and m.user_id = v_user;
  end if;

  -- Anything other than 'active' means "should not be working in this team".
  -- Dropping the membership is what actually revokes access — RLS reads
  -- memberships, not roster status.
  --
  -- Deliberately NOT reversed on reactivation: with several teams owned by
  -- one workspace there is no unambiguous membership to restore, and silently
  -- re-granting access is the wrong default. Re-invite instead.
  if new.status is distinct from old.status and new.status <> 'active' then
    delete from public.team_memberships m
     using public.teams t
     where t.id = m.team_id
       and t.owner_user_id = new.workspace_user_id
       and m.user_id = v_user;
  end if;

  return new;
end;
$$;

drop trigger if exists on_roster_update_sync_membership on public.team_members;
create trigger on_roster_update_sync_membership
  after update on public.team_members
  for each row execute function public.sync_membership_from_roster();

/* -------------------------------------------------------------------------- */
/* Deleting a roster row ends the membership                                  */
/* -------------------------------------------------------------------------- */

create or replace function public.revoke_membership_on_roster_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
begin
  v_user := public.roster_row_user_id(old.user_id, old.email);
  if v_user is null then
    return old;
  end if;

  -- Same guard: removing the owner's own roster row must not evict them.
  if exists (
    select 1 from public.teams t
     where t.owner_user_id = old.workspace_user_id
       and t.owner_user_id = v_user
  ) then
    return old;
  end if;

  delete from public.team_memberships m
   using public.teams t
   where t.id = m.team_id
     and t.owner_user_id = old.workspace_user_id
     and m.user_id = v_user;

  return old;
end;
$$;

drop trigger if exists on_roster_delete_revoke_membership on public.team_members;
create trigger on_roster_delete_revoke_membership
  after delete on public.team_members
  for each row execute function public.revoke_membership_on_roster_delete();

/* -------------------------------------------------------------------------- */
/* One-time reconciliation                                                    */
/* -------------------------------------------------------------------------- */

-- Existing members are running on whatever role they were invited with.
-- Bring memberships in line with the roster the admin has been editing.
update public.team_memberships m
   set role_id = tm.role_id
  from public.team_members tm
  join public.teams t on t.owner_user_id = tm.workspace_user_id
 where m.team_id = t.id
   and m.user_id = public.roster_row_user_id(tm.user_id, tm.email)
   and m.user_id <> t.owner_user_id
   and tm.status = 'active'
   and m.role_id is distinct from tm.role_id;
