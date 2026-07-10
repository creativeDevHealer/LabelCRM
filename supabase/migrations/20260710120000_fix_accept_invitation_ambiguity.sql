-- Fix: accepting a team invitation failed with
--   `column reference "team_id" is ambiguous`.
--
-- `accept_team_invitation` RETURNS TABLE (team_id, team_name), and in
-- plpgsql those output columns are variables in scope for the whole
-- function body. The membership insert's `on conflict (team_id, user_id)`
-- clause could therefore refer to either the `team_memberships.team_id`
-- column or the output variable — Postgres refuses to guess and aborts.
--
-- `#variable_conflict use_column` resolves such collisions in favor of the
-- column, which is always what this function body means. The output names
-- must stay as-is — the app reads `row.team_id` / `row.team_name` from the
-- rpc result (src/lib/db/teams.ts).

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
begin
  -- Pull invitation by token.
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

  -- Email must match the signed-in user's auth email. This stops user A
  -- from accepting user B's invitation just because they grabbed B's
  -- link.
  select email into v_user_email
    from auth.users
    where id = auth.uid()
    limit 1;
  if v_user_email is null or lower(v_user_email) <> lower(v_invitation.email) then
    raise exception 'Email mismatch' using errcode = 'P0005';
  end if;

  -- Insert membership (idempotent thanks to unique constraint).
  insert into public.team_memberships (team_id, user_id, role_id)
  values (v_invitation.team_id, auth.uid(), v_invitation.role_id)
  on conflict (team_id, user_id) do nothing;

  -- Mark invitation accepted.
  update public.team_invitations
    set accepted_at = now()
    where id = v_invitation.id;

  return query
    select t.id, t.name
    from public.teams t
    where t.id = v_invitation.team_id;
end;
$$;
