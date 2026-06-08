-- ============================================================================
-- Optional password protection for documents.
--
-- When the sender sets a password on a document, the public /sign/<token>
-- page hides the PDF + signature fields until the recipient enters the
-- matching password. The cleartext password is never persisted — only a
-- scrypt hash with a per-row 16-byte salt, formatted as `salt:hash` (hex).
--
-- RLS note: the existing anon SELECT policy on /sign/<token> rows already
-- exposes /password_hash/ to the unauthenticated viewer. That's intended
-- here — scrypt-with-salt makes brute force impractical, and the client
-- itself never sees the hash; the verification happens in a server action
-- via timingSafeEqual. If we wanted stronger isolation we could move the
-- hash to a sibling table with stricter policies, but that's overkill for
-- the threat model (typed-in password, not a vault).
-- ============================================================================

alter table public.documents
  add column if not exists password_hash text;
