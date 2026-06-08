-- ============================================================================
-- avatars bucket — public storage for team-member profile photos.
-- Path layout: <workspace_user_id>/<sha-prefix>.<ext>
-- Public read so the image URLs persisted in `team_members.avatar_url`
-- render directly without signed-URL refresh. Write/update/delete are
-- scoped to the owner of the workspace folder so members can't touch
-- another workspace's images.
-- ============================================================================

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

-- Anyone (incl. anonymous) can read avatars — they're displayed in
-- public-ish surfaces (the users grid, drawers, mentions).
drop policy if exists "public_read_avatars" on storage.objects;
create policy "public_read_avatars" on storage.objects
  for select using (bucket_id = 'avatars');

-- Insert / update / delete are restricted to files whose first path
-- segment matches the requester's auth uid. So workspace A can never
-- write into workspace B's folder.
drop policy if exists "own_insert_avatars" on storage.objects;
create policy "own_insert_avatars" on storage.objects
  for insert with check (
    bucket_id = 'avatars'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "own_update_avatars" on storage.objects;
create policy "own_update_avatars" on storage.objects
  for update using (
    bucket_id = 'avatars'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

drop policy if exists "own_delete_avatars" on storage.objects;
create policy "own_delete_avatars" on storage.objects
  for delete using (
    bucket_id = 'avatars'
    and auth.uid()::text = (storage.foldername(name))[1]
  );
