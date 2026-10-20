/*
 * Drop-off by page — the console's signup + onboarding journey.
 *
 * The client could see "78 opened /signup, 8 registered" but not where the
 * other 70 left. This counts distinct PEOPLE per step in a date range:
 *
 *   signup_started          opened /signup               (anonymous visitor id)
 *   user_signed_up          code sent / Google account   (user)
 *   email_verified          code accepted / Google       (user)
 *   onboarding_step_viewed  each onboarding page, by metadata.step (user)
 *   trial_started / subscription_started                 (user)
 *
 * People, not events: a reload or a second visit to a page counts once.
 * Test workspaces are excluded twice over — by the event's workspace, and by
 * its user owning a test workspace — because signup events are written
 * before any workspace exists (team_id is null on them).
 */
create or replace function public.super_admin_journey_counts(
  p_from timestamptz,
  p_to   timestamptz
)
returns table (
  event_type text,
  step       text,
  people     bigint
)
language sql stable security definer
set search_path = public
as $$
  with test_teams as (
    select public.super_admin_test_team_ids() as id
  ),
  test_users as (
    select t.owner_user_id as id
      from public.teams t
     where t.id in (select id from test_teams)
  )
  select e.event_type,
         coalesce(e.metadata ->> 'step', ''),
         count(distinct coalesce(e.user_id::text, e.metadata ->> 'visitorId'))
    from public.analytics_events e
   where e.created_at >= p_from
     and e.created_at <= p_to
     and e.event_type in (
       'signup_started',
       'user_signed_up',
       'email_verified',
       'onboarding_step_viewed',
       'trial_started',
       'subscription_started'
     )
     and (e.team_id is null or e.team_id not in (select id from test_teams))
     and (e.user_id is null or e.user_id not in (select id from test_users))
   group by 1, 2
$$;

revoke execute on function public.super_admin_journey_counts(timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.super_admin_journey_counts(timestamptz, timestamptz)
  to service_role;
