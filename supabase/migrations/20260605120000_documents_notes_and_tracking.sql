-- ============================================================================
-- Internal-vs-external notes, plus explicit send-tracking timestamp.
--
-- The existing `notes` column becomes the INTERNAL notes — strictly for the
-- sending team, never shown to the recipient, never included in outgoing
-- emails. A new `email_notes` column holds the message body the sender
-- wants the recipient to see in the email/WhatsApp text; it never appears
-- inside the PDF or on the sign page UI.
--
-- `sent_at` is the moment the document moved to "נשלח ללקוח" (sent). We
-- track it explicitly rather than inferring from status because a doc can
-- be re-sent / re-issued and we want the original first-send timestamp
-- visible in the table column without scanning the activity log.
-- ============================================================================

alter table public.documents
  add column if not exists email_notes text not null default '',
  add column if not exists sent_at timestamptz;
