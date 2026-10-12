/*
 * Create the profiles row for every auth user who has none.
 *
 * `on_auth_user_created` (20260513120000_profiles.sql) inserts a profile for
 * each NEW signup, but users who existed before that migration were never
 * backfilled, and the app cannot insert one itself (profiles has no insert
 * policy). Without a row, every profile write — walkthrough "seen" state,
 * name, phone, avatar — updates zero rows and reports success.
 *
 * Found 2026-10-12: one such account (Ron Ashri, Google sign-in, created
 * 2026-05-13) saw the tour on every page. Idempotent.
 */
insert into public.profiles (id, full_name, onboarding_completed)
select
  u.id,
  nullif(
    coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name'),
    ''
  ),
  coalesce(u.raw_user_meta_data ->> 'onboarding_completed', '') = 'true'
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;
