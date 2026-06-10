-- ============================================================================
-- Spec 11 (User Management) — additive columns on team_members.
--
--   11.3 Email verification: `email_verified` boolean + `verification_sent_at`
--        timestamp (drives the "Resend Verification" UI rate limit).
--   11.4 Removed-date soft-delete: `removed_at` timestamp; null while active,
--        set when the user transitions to inactive (or via explicit archive).
--
-- All three default to safe values so old rows keep working unchanged. The
-- type layer projects legacy status values onto the new binary set via
-- `normalizeStatus()` so no data migration is required for spec 11.1.
-- ============================================================================

alter table public.team_members
  add column if not exists email_verified       boolean       not null default false,
  add column if not exists verification_sent_at timestamptz   null,
  add column if not exists removed_at           timestamptz   null;

comment on column public.team_members.email_verified is
  'Spec 11.3 — true once the user has clicked the one-time verification link.';
comment on column public.team_members.verification_sent_at is
  'Spec 11.3 — last time a verification email was sent (drives 60s resend cooldown).';
comment on column public.team_members.removed_at is
  'Spec 11.4 — soft-delete timestamp. Set automatically when status transitions to inactive.';
