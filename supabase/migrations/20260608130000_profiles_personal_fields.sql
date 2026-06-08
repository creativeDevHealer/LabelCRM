-- ============================================================================
-- profiles — personal-profile fields used by /dashboard/profile.
-- The original `profiles` row covers full_name + company_name +
-- occupation from onboarding. The personal-profile page also displays:
--   - phone        (free-text)
--   - email        (cached from auth.users for inline editing display)
--   - role         (display string — e.g. "מנהל מערכת" / "שירות לקוחות")
--   - avatar_url   (uploaded photo path or public URL)
--   - signature_*  (the rendered email/document signature block)
-- Defaults are empty strings so the form binds cleanly on first load.
-- ============================================================================

alter table public.profiles
  add column if not exists phone           text not null default '',
  add column if not exists email           text not null default '',
  add column if not exists role            text not null default '',
  add column if not exists avatar_url      text not null default '',
  add column if not exists signature_name  text not null default '',
  add column if not exists signature_role  text not null default '',
  add column if not exists signature_phone text not null default '';
