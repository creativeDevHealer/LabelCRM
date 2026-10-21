/*
 * Journey table: add the Landing Page row (Dev Corrections 13, Task 4 —
 * the client's example funnel starts at "Landing Page").
 *
 * Same function as 20261021130000_signup_journey_counts.sql with
 * `landing_page_viewed` added to the counted events. `create or replace`
 * with an unchanged signature, so it applies whether or not that migration
 * has been pushed yet (they apply in order).
 *
 * People are `user_id ?? metadata.visitorId`. Since this change the public
 * beacon moves a browser's anonymous events onto the user once it has an
 * account, so a visitor who answered the questionnaire before Sign Up is one
 * person across the whole table.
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
       'landing_page_viewed',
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
