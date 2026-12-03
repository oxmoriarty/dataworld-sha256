-- Migration 0006: Storage buckets and storage.objects policies (design 4.4, R-15.1, R-15.2).
--
--   * Two private buckets (`public = false`): `source-csv` and `backups`, with bucket-level
--     size and MIME restrictions as technical safeguards (not quotas, R-14.5).
--   * Policies on storage.objects are TO authenticated only. Nothing is granted to `anon` or
--     PUBLIC, so requests without a session have no Storage access (R-15.2 AC3).
--   * Read and delete: only objects of these buckets inside the caller's own folder
--     (first path segment = the caller's user id).
--   * Insert (reserve-then-upload): allowed only inside the caller's own folder AND when a
--     metadata row for exactly this path exists in the matching table (source_files for
--     `source-csv`, world_backups for `backups`), owned by the caller, in upload_state
--     'reserved'. Once the client marks the row 'uploaded', a second insert is refused.
--   * No UPDATE policy: no overwrite, no upsert (upsert would also need SELECT and UPDATE).
--   * No SECURITY DEFINER, no dynamic SQL, no counting. RLS on storage.objects is managed by
--     Supabase and is not altered here. This file never deletes storage rows.
--
-- Documentation sources (consulted when this file was written, see supabase/README.md):
--   * https://supabase.com/docs/guides/storage/security/access-control
--       CONFIRMED: policies on storage.objects control every file operation; upload needs only
--       an INSERT policy; upsert additionally needs SELECT and UPDATE; policy syntax
--       `create policy ... on storage.objects for insert to authenticated with check (...)`;
--       no policy is needed on storage.buckets for server-side file operations.
--       NOT STATED on the page: that RLS is already enabled on storage.objects. The page says
--       "by default Storage does not allow any uploads to buckets without RLS policies", which
--       implies it. Verify in P16.5.
--   * https://supabase.com/docs/guides/storage/schema/helper-functions
--       CONFIRMED: storage.foldername(name) returns the array of folders, so
--       (storage.foldername(name))[1] is the first path segment.
--   * https://supabase.com/docs/guides/storage/buckets/creating-buckets
--       CONFIRMED: buckets can be created with `insert into storage.buckets (id, name, public)`;
--       per-bucket size and MIME restrictions exist.
--   * https://supabase.com/docs/guides/storage/schema/design
--       CONFIRMED: storage.buckets has columns id, name, public, file_size_limit (bigint, bytes)
--       and allowed_mime_types (text[]). The page calls the storage schema read-only apart from
--       Storage API use and custom indexes; the bucket insert is the documented SQL way.
--   * https://supabase.com/docs/guides/storage/uploads/file-limits
--       CONFIRMED: the global file size limit cannot exceed 50 MB on the Free plan, and a bucket
--       limit cannot exceed the global limit. The `backups` limit is 50,000,000 bytes, which
--       stays within the Free plan maximum whether "50 MB" means 50,000,000 or 52,428,800 bytes
--       (unconfirmed). Keep the Global file size limit at 50 MB (the Free plan maximum).
--   UNCONFIRMED: whether `on conflict (id) do update` on storage.buckets is supported for every
--   Storage release, and whether the SQL editor role may insert into storage.buckets. Both are
--   checked by the owner in P16.5. Note the Storage API checks the declared MIME type of the
--   upload, not the file content (content checks are the client's job, R-2.2 AC5).
--
-- Path rules match the CHECK constraints of 0003:
--   source-csv: <user_id>/<world_id>/<file_id>.csv
--   backups:    <user_id>/<backup_id>.dataworld.json or .dataworld.json.gz

-- Buckets ---------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('source-csv', 'source-csv', false, 10485760, array['text/csv', 'text/plain', 'application/vnd.ms-excel']),
  ('backups', 'backups', false, 50000000, array['application/json', 'application/gzip'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Policies on storage.objects ----------------------------------------------------------------------
drop policy if exists "own files read" on storage.objects;
create policy "own files read" on storage.objects for select to authenticated
  using (bucket_id in ('source-csv', 'backups') and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "own files insert" on storage.objects;
create policy "own files insert" on storage.objects for insert to authenticated
  with check (
    (storage.foldername(name))[1] = (select auth.uid())::text
    and (
      (bucket_id = 'source-csv' and exists (
        select 1 from public.source_files f
        where f.storage_path = name and f.user_id = (select auth.uid()) and f.upload_state = 'reserved'))
      or
      (bucket_id = 'backups' and exists (
        select 1 from public.world_backups b
        where b.storage_path = name and b.user_id = (select auth.uid()) and b.upload_state = 'reserved'))
    )
  );

drop policy if exists "own files delete" on storage.objects;
create policy "own files delete" on storage.objects for delete to authenticated
  using (bucket_id in ('source-csv', 'backups') and (storage.foldername(name))[1] = (select auth.uid())::text);
