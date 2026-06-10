-- ============================================================================
-- Spec 5.x security follow-up — pipeline-attachments storage was
-- tenant-wide.
--
-- BUG (audit finding):
--   The original RLS on `storage.objects` for the
--   `pipeline-attachments` bucket scoped read/write/delete on
--   `auth.role() = 'authenticated'` only — meaning ANY logged-in
--   user could read or modify ANY other tenant's pipeline
--   attachments by guessing object paths.
--
-- FIX:
--   Scope each operation on the path's first segment matching the
--   caller's auth.uid(). The application (DAL) already stores
--   attachments under `<user-id>/<filename>` — see
--   `uploadPipelineItemAttachment` in src/lib/db/pipelines.ts.
--   This migration just enforces it at the storage layer.
--
-- Compatibility:
--   If any historical attachments were uploaded with a different
--   prefix (pre-spec-5 layout), they become inaccessible after
--   this migration. A "fix forward" data migration could be added
--   if logs show such rows. Empty at time of writing.
-- ============================================================================

-- Make the bucket private — it was created with `public=true` which
-- means anyone with the URL could fetch attachments without any auth.
-- Server actions sign URLs as needed via `createSignedUrl`, so the
-- bucket doesn't need public exposure.
update storage.buckets
  set public = false
  where id = 'pipeline-attachments';

drop policy if exists "auth read pipeline-attachments" on storage.objects;
create policy "auth read pipeline-attachments" on storage.objects
  for select using (
    bucket_id = 'pipeline-attachments'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "auth write pipeline-attachments" on storage.objects;
create policy "auth write pipeline-attachments" on storage.objects
  for insert with check (
    bucket_id = 'pipeline-attachments'
    and auth.role() = 'authenticated'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "auth delete pipeline-attachments" on storage.objects;
create policy "auth delete pipeline-attachments" on storage.objects
  for delete using (
    bucket_id = 'pipeline-attachments'
    and auth.uid()::text = (storage.foldername(name))[1]
  );
