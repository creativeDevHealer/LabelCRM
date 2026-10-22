-- ============================================================================
-- Admins manage roles (client decision, Ron 2026-10-23).
--
-- Until now only the workspace OWNER could create / edit / delete roles
-- (`own_*_team_roles` policies, 20260606140000: auth.uid() = workspace_user_id).
-- Admins must be able to do everything the owner does in the roles dialog —
-- create, rename, delete, and toggle every module permission and capability
-- (including "צפייה בתובנות AI של הצוות"). Permissions stay ROLE-BASED.
--
-- "Admin" is a CAPABILITY, not a role name, so a renamed admin role keeps
-- working: a member whose role (in the owner's workspace) holds
-- `system_permissions.architecture_changes = true` ("עריכת ארכיטקטורה
-- והגדרות" — the seeded 'מנהל מערכת' role is the only system role seeded
-- with it).
--
--   1. can_manage_team_roles(workspace_user_id) — owner, OR a member holding
--      the admin capability in that workspace, OR a Super Admin in "Login as
--      Admin" (§24) impersonation. Read-only "View Workspace" (§23)
--      impersonation is excluded (impersonated_team_ids(true)).
--   2. team_roles INSERT / UPDATE / DELETE policies use it instead of
--      owner-only. System roles still can't be deleted by anyone.
--   3. Guardrails, enforced in the database (trigger) for every non-owner:
--        - the admin capability can't be removed from, and an admin-capable
--          role can't be deleted if it is the LAST admin-capable role in the
--          workspace;
--        - a caller can't remove the admin capability from, or delete, a role
--          they themselves hold (no self-demotion / self-lockout);
--        - a role can't be moved to another workspace, and `is_system` can't
--          be set or cleared (that is what protects the seeded roles from
--          deletion).
--      The owner is exempt: ownership grants full rights regardless of roles,
--      so the owner can never be locked out and may reshape roles freely.
--   4. Role-name bookkeeping on the legacy roster (`team_members.role_name`)
--      moves into triggers: that table is owner-write-only, so the app-side
--      refresh silently did nothing for an admin.
--
-- Not changed: assigning roles to people (team_members / team_memberships /
-- invitations) stays owner-only — it is part of member management (seats,
-- billing, removal), not of the roles dialog.
-- ============================================================================

/* ========================================================================== */
/* STEP 1 — who may manage a workspace's roles                                */
/* ========================================================================== */

create or replace function public.is_team_roles_admin(p_workspace_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  -- A member (not the owner) whose role in this workspace holds the admin
  -- capability. Roles are keyed by the owner's workspace, shared by all of
  -- the owner's teams — a known Phase-2 limitation.
  select exists (
    select 1
      from public.team_memberships m
      join public.teams t       on t.id = m.team_id
      join public.team_roles r  on r.id = m.role_id
     where m.user_id = auth.uid()
       and t.owner_user_id = p_workspace_user_id
       and r.workspace_user_id = p_workspace_user_id
       and r.system_permissions ->> 'architecture_changes' = 'true'
  )
$$;

create or replace function public.can_manage_team_roles(p_workspace_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select auth.uid() is not null and (
       auth.uid() = p_workspace_user_id
    or public.is_team_roles_admin(p_workspace_user_id)
    -- Super Admin §24 ("Login as Admin") only — 'view' sessions excluded.
    or exists (
         select 1
           from public.teams t
           join public.impersonated_team_ids(true) i on i = t.id
          where t.owner_user_id = p_workspace_user_id
       )
  )
$$;

comment on function public.can_manage_team_roles(uuid) is
  'Owner, a member holding system_permissions.architecture_changes in that '
  'workspace, or a §24 admin-mode impersonation. Drives team_roles writes.';

/* ========================================================================== */
/* STEP 2 — team_roles write policies                                         */
/* ========================================================================== */

drop policy if exists "own_insert_team_roles" on public.team_roles;
drop policy if exists "manage_insert_team_roles" on public.team_roles;
create policy "manage_insert_team_roles" on public.team_roles
  for insert with check (public.can_manage_team_roles(workspace_user_id));

drop policy if exists "own_update_team_roles" on public.team_roles;
drop policy if exists "manage_update_team_roles" on public.team_roles;
create policy "manage_update_team_roles" on public.team_roles
  for update
  using (public.can_manage_team_roles(workspace_user_id))
  with check (public.can_manage_team_roles(workspace_user_id));

drop policy if exists "own_delete_team_roles" on public.team_roles;
drop policy if exists "manage_delete_team_roles" on public.team_roles;
create policy "manage_delete_team_roles" on public.team_roles
  for delete using (
    public.can_manage_team_roles(workspace_user_id) and is_system = false
  );

/* ========================================================================== */
/* STEP 3 — guardrails                                                        */
/* ========================================================================== */

create or replace function public.guard_team_role_change()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_ws        uuid;
  v_old_admin boolean;
  v_new_admin boolean;
  v_own_role  boolean;
  v_others    boolean;
begin
  -- Service-role / maintenance paths (no end user) are not policed here.
  if v_uid is null then
    return coalesce(new, old);
  end if;

  if tg_op = 'INSERT' then
    if v_uid <> new.workspace_user_id and new.is_system then
      raise exception 'לא ניתן ליצור תפקיד מערכת' using errcode = '42501';
    end if;
    return new;
  end if;

  v_ws := old.workspace_user_id;

  if tg_op = 'UPDATE' then
    if new.workspace_user_id is distinct from old.workspace_user_id then
      raise exception 'לא ניתן להעביר תפקיד לחשבון אחר' using errcode = '42501';
    end if;
    if v_uid <> v_ws and new.is_system is distinct from old.is_system then
      raise exception 'לא ניתן לשנות תפקיד מערכת לתפקיד רגיל' using errcode = '42501';
    end if;
  end if;

  -- The owner always keeps full rights, so nothing below can lock them out.
  if v_uid = v_ws then
    return coalesce(new, old);
  end if;

  v_old_admin := coalesce(old.system_permissions ->> 'architecture_changes', 'false') = 'true';
  v_new_admin := tg_op = 'UPDATE'
             and coalesce(new.system_permissions ->> 'architecture_changes', 'false') = 'true';

  -- Only losing the admin capability (edit that turns it off, or deleting an
  -- admin-capable role) can lock anyone out.
  if not v_old_admin or v_new_admin then
    return coalesce(new, old);
  end if;

  select exists (
    select 1
      from public.team_memberships m
      join public.teams t on t.id = m.team_id
     where m.user_id = v_uid
       and t.owner_user_id = v_ws
       and m.role_id = old.id
  ) into v_own_role;
  if v_own_role then
    if tg_op = 'DELETE' then
      raise exception 'לא ניתן למחוק את התפקיד שלך — היית מאבד/ת את הרשאות הניהול'
        using errcode = '42501';
    end if;
    raise exception 'לא ניתן להסיר את הרשאת הניהול מהתפקיד שלך'
      using errcode = '42501';
  end if;

  select exists (
    select 1 from public.team_roles r
     where r.workspace_user_id = v_ws
       and r.id <> old.id
       and r.system_permissions ->> 'architecture_changes' = 'true'
  ) into v_others;
  if not v_others then
    raise exception 'זהו התפקיד האחרון עם הרשאת ניהול — יש להשאיר לפחות תפקיד מנהל אחד'
      using errcode = '42501';
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists a_guard_team_role_change on public.team_roles;
create trigger a_guard_team_role_change
  before insert or update or delete on public.team_roles
  for each row execute function public.guard_team_role_change();

/* ========================================================================== */
/* STEP 4 — roster role_name bookkeeping                                      */
/*                                                                            */
/* team_members is owner-write-only, so the app's own refresh after a rename  */
/* or delete only worked for the owner. Doing it here keeps the denormalised  */
/* name right whoever edits the role. (role_id itself is nulled by the FK's   */
/* ON DELETE SET NULL on both team_members and team_memberships.)             */
/* ========================================================================== */

create or replace function public.sync_roster_role_name()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    update public.team_members
       set role_name = ''
     where role_id = old.id;
    return old;
  end if;
  if new.name is distinct from old.name then
    update public.team_members
       set role_name = new.name
     where role_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists b_sync_roster_role_name_update on public.team_roles;
create trigger b_sync_roster_role_name_update
  after update of name on public.team_roles
  for each row execute function public.sync_roster_role_name();

drop trigger if exists b_sync_roster_role_name_delete on public.team_roles;
create trigger b_sync_roster_role_name_delete
  before delete on public.team_roles
  for each row execute function public.sync_roster_role_name();
