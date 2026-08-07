-- ============================================================================
-- Reconcile invitation state with membership state.
--
-- `team_invitations.accepted_at` was only ever set by `accept_team_invitation`,
-- i.e. by someone clicking an invite link. Membership can begin or end without
-- that ever happening, so the two drift:
--
--   * Invite → accept → leave the team → invite again. The second invitation
--     is a fresh row (the pending-unique index is partial, so a new one is
--     always allowed) and there is nothing left for the invitee to do: they
--     may already hold a membership, or accepting is a no-op. The row sits
--     "pending" forever while the person is visibly in the team — exactly the
--     reported state.
--   * Removing a member leaves their old invitation rows behind, so the
--     history never resets.
--
-- Rather than add more places that remember to fix this up, membership itself
-- becomes the source of truth: gaining one settles any outstanding invitation,
-- losing one clears the stale ones so a fresh invite can be sent.
-- ============================================================================

/* -------------------------------------------------------------------------- */
/* Gaining a membership settles the invitation                                */
/* -------------------------------------------------------------------------- */

create or replace function public.settle_invitations_on_join()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
begin
  select u.email into v_email from auth.users u where u.id = new.user_id;
  if v_email is null then
    return new;
  end if;

  update public.team_invitations i
     set accepted_at = coalesce(i.accepted_at, now())
   where i.team_id = new.team_id
     and lower(i.email) = lower(v_email)
     and i.accepted_at is null
     and i.revoked_at is null;

  return new;
end;
$$;

drop trigger if exists on_membership_settle_invitations on public.team_memberships;
create trigger on_membership_settle_invitations
  after insert on public.team_memberships
  for each row execute function public.settle_invitations_on_join();

/* -------------------------------------------------------------------------- */
/* Losing a membership clears stale invitations                               */
/* -------------------------------------------------------------------------- */

-- Revoked rather than deleted: the invitation is a record of something that
-- was actually sent, and `listTeamInvitations` already hides revoked rows.
create or replace function public.revoke_invitations_on_leave()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
begin
  select u.email into v_email from auth.users u where u.id = old.user_id;
  if v_email is null then
    return old;
  end if;

  update public.team_invitations i
     set revoked_at = now()
   where i.team_id = old.team_id
     and lower(i.email) = lower(v_email)
     and i.accepted_at is null
     and i.revoked_at is null;

  return old;
end;
$$;

drop trigger if exists on_membership_revoke_invitations on public.team_memberships;
create trigger on_membership_revoke_invitations
  after delete on public.team_memberships
  for each row execute function public.revoke_invitations_on_leave();

/* -------------------------------------------------------------------------- */
/* One-time cleanup of rows already stuck                                     */
/* -------------------------------------------------------------------------- */

-- Anyone showing as "pending" who is demonstrably already in the team.
update public.team_invitations i
   set accepted_at = now()
 where i.accepted_at is null
   and i.revoked_at is null
   and exists (
     select 1
       from public.team_memberships m
       join auth.users u on u.id = m.user_id
      where m.team_id = i.team_id
        and lower(u.email) = lower(i.email)
   );
