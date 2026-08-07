-- ============================================================================
-- Let teammates see who each other are.
--
-- `profiles` is a PERSONAL table: its only select policy is `auth.uid() = id`.
-- That is correct — the row carries phone, bank details and signature blocks,
-- none of which a teammate has any business reading. But it also means the
-- team-management screen could not resolve a single member's name: the query
-- behind it selected `profiles` directly, so every row except the caller's own
-- came back empty and the UI fell back to the literal "משתמש". A team owner
-- looking at four members saw four identical anonymous rows.
--
-- Rather than widen the table policy, this exposes the identity fields — and
-- only those — through a security-definer function, the same shape already
-- used for team_subscription() and billing_grace().
--
-- Deliberately NOT returned: phone, bank_*, signature_*, company_name and
-- every other personal column. Membership of a team is consent to be
-- identified in it, not consent to hand over a profile.
-- ============================================================================

create or replace function public.team_member_profiles(p_team_id uuid)
returns table (
  user_id    uuid,
  full_name  text,
  email      text,
  avatar_url text
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, coalesce(p.full_name, ''), coalesce(p.email, ''),
         coalesce(p.avatar_url, '')
    from public.team_memberships m
    join public.profiles p on p.id = m.user_id
   where m.team_id = p_team_id
     -- The caller must belong to (or own) the team they are asking about.
     -- Without this any authenticated user could enumerate any team's roster.
     and (
       exists (
         select 1 from public.teams t
          where t.id = p_team_id and t.owner_user_id = auth.uid()
       )
       or exists (
         select 1 from public.team_memberships mine
          where mine.team_id = p_team_id and mine.user_id = auth.uid()
       )
     )
$$;

revoke all on function public.team_member_profiles(uuid) from public;
grant execute on function public.team_member_profiles(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Backfill profiles.email.
--
-- The column has existed since 20260608130000 ("cached from auth.users") but
-- nothing has been keeping it current, so it is empty for most rows — which
-- would leave the email fallback as blank as the name it replaces.
-- ----------------------------------------------------------------------------

update public.profiles p
   set email = u.email
  from auth.users u
 where u.id = p.id
   and coalesce(p.email, '') = ''
   and u.email is not null;

-- Keep it current from here on. The signup trigger already creates the profile
-- row; this fires on the auth side so an email change propagates too.
create or replace function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email is not null then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_sync on auth.users;
create trigger on_auth_user_email_sync
  after insert or update of email on auth.users
  for each row execute function public.sync_profile_email();
