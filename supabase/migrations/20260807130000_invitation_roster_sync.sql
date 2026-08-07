-- ============================================================================
-- Keep the user-management roster in step with invitations.
--
-- Two tables describe "who is on this team" and nothing has ever connected
-- them:
--
--   team_members      — the roster the User Management page reads and edits
--                       (role, permissions, status, last login).
--   team_memberships  — who actually accepted and can sign in. This is what
--                       RLS reads (readable_team_ids / writable_team_ids).
--
-- Inviting somebody wrote a `team_invitations` row; accepting wrote a
-- `team_memberships` row. Neither ever wrote a `team_members` row. The result:
-- an invited user could sign in and read the team's data while being invisible
-- on the page the owner uses to assign their role, restrict them, or
-- deactivate them. The owner had no way to see them, let alone permission them.
--
-- After this migration the roster row is created when the invitation is sent
-- (status 'pending') and promoted on acceptance (status 'active', linked to
-- the real account).
-- ============================================================================

/* -------------------------------------------------------------------------- */
/* STEP 1 — link a roster row to the account it represents                    */
/* -------------------------------------------------------------------------- */

-- Until now a roster row was identified only by email, so nothing could tie it
-- to the signed-in user — which is also why "last login" could never be
-- populated for an invited member.
alter table public.team_members
  add column if not exists user_id uuid references auth.users (id) on delete set null;

create index if not exists team_members_user_idx
  on public.team_members (user_id);

-- One roster row per person per workspace. The invite path upserts on this,
-- so re-inviting somebody updates their row instead of duplicating them.
create unique index if not exists team_members_workspace_email_key
  on public.team_members (workspace_user_id, lower(email))
  where email <> '';

/* -------------------------------------------------------------------------- */
/* STEP 2 — accepting an invitation promotes the roster row                   */
/* -------------------------------------------------------------------------- */

create or replace function public.accept_team_invitation(p_token text)
returns table (
  team_id   uuid,
  team_name text
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_invitation record;
  v_user_email text;
  v_owner uuid;
begin
  select i.id, i.team_id, i.email, i.role_id, i.accepted_at, i.revoked_at, i.expires_at
    into v_invitation
    from public.team_invitations i
    where i.token = p_token
    limit 1;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0001';
  end if;
  if v_invitation.accepted_at is not null then
    raise exception 'Invitation already accepted' using errcode = 'P0002';
  end if;
  if v_invitation.revoked_at is not null then
    raise exception 'Invitation revoked' using errcode = 'P0003';
  end if;
  if v_invitation.expires_at < now() then
    raise exception 'Invitation expired' using errcode = 'P0004';
  end if;

  select email into v_user_email
    from auth.users
    where id = auth.uid()
    limit 1;
  if v_user_email is null or lower(v_user_email) <> lower(v_invitation.email) then
    raise exception 'Email mismatch' using errcode = 'P0005';
  end if;

  insert into public.team_memberships (team_id, user_id, role_id)
  values (v_invitation.team_id, auth.uid(), v_invitation.role_id)
  on conflict (team_id, user_id) do nothing;

  update public.team_invitations
    set accepted_at = now()
    where id = v_invitation.id;

  -- Promote the roster row the invite created. Runs security-definer because
  -- the accepting user is not the workspace owner and could never write to
  -- the owner's roster under RLS.
  select t.owner_user_id into v_owner
    from public.teams t where t.id = v_invitation.team_id;

  if v_owner is not null then
    update public.team_members
       set status     = 'active',
           user_id    = auth.uid(),
           updated_at = now()
     where workspace_user_id = v_owner
       and lower(email) = lower(v_invitation.email);

    -- Nothing to promote (invited before this migration, or the row was
    -- deleted) — create it so the owner can still manage them.
    if not found then
      insert into public.team_members (
        workspace_user_id, user_id, full_name, email,
        role_id, role_name, status
      )
      select v_owner, auth.uid(), coalesce(p.full_name, ''), v_invitation.email,
             v_invitation.role_id, coalesce(r.name, ''), 'active'
        from (select 1) x
        left join public.profiles p on p.id = auth.uid()
        left join public.team_roles r on r.id = v_invitation.role_id
      on conflict do nothing;
    end if;
  end if;

  return query
    select t.id, t.name
    from public.teams t
    where t.id = v_invitation.team_id;
end;
$$;

revoke all on function public.accept_team_invitation(text) from public;
grant execute on function public.accept_team_invitation(text) to authenticated;

/* -------------------------------------------------------------------------- */
/* STEP 3 — backfill members who joined before any of this existed            */
/* -------------------------------------------------------------------------- */

-- Everyone already holding a membership but missing from their team owner's
-- roster. Without this they stay invisible on the User Management page even
-- after the code change.
insert into public.team_members (
  workspace_user_id, user_id, full_name, email, role_id, role_name, status
)
select t.owner_user_id,
       m.user_id,
       coalesce(p.full_name, ''),
       coalesce(nullif(p.email, ''), u.email, ''),
       m.role_id,
       coalesce(r.name, ''),
       'active'
  from public.team_memberships m
  join public.teams t          on t.id = m.team_id
  left join public.profiles p  on p.id = m.user_id
  left join auth.users u       on u.id = m.user_id
  left join public.team_roles r on r.id = m.role_id
 where m.user_id <> t.owner_user_id
   and coalesce(nullif(p.email, ''), u.email, '') <> ''
   and not exists (
     select 1 from public.team_members tm
      where tm.workspace_user_id = t.owner_user_id
        and lower(tm.email) = lower(coalesce(nullif(p.email, ''), u.email, ''))
   )
on conflict do nothing;

-- Link roster rows that already matched by email but were never tied to an
-- account, so "last login" and permission targeting have something to key on.
update public.team_members tm
   set user_id = m.user_id
  from public.team_memberships m
  join public.teams t on t.id = m.team_id
  left join public.profiles p on p.id = m.user_id
  left join auth.users u on u.id = m.user_id
 where tm.user_id is null
   and tm.workspace_user_id = t.owner_user_id
   and lower(tm.email) = lower(coalesce(nullif(p.email, ''), u.email, ''))
   and coalesce(nullif(p.email, ''), u.email, '') <> '';
