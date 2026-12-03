-- Catalog checks for the access rules (R-19.1 AC3, R-14.2, R-14.5 AC1, R-15.1, R-15.2).
--
-- Owner-run, read-only. Paste each query into the Supabase SQL Editor and compare the result
-- with the "Expected" comment above it. Every statement is a SELECT. Nothing here changes data,
-- and no SQL function is created. Status: not yet run. Record the output in docs/migrations.md.
--
-- The 13 application tables are: worlds, entities, relationships, world_layouts, scenarios,
-- scenario_results, impact_reports, provenance_events, anchor_transactions, verification_checks,
-- source_files, world_backups, app_notices.

-- 1. RLS is enabled on every public table.
-- Expected: 13 rows, every row has rls_enabled = true. Any other table in public that appears
-- here must also show true.
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p')
order by c.relname;

-- 2. Tables in public with RLS disabled.
-- Expected: 0 rows.
select c.relname as table_without_rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;

-- 3. No policy applies to anon or PUBLIC, in public or in storage.
-- Expected: 0 rows. (roles = {public} means PUBLIC.)
select schemaname, tablename, policyname, roles
from pg_policies
where schemaname in ('public', 'storage')
  and ('anon' = any (roles) or 'public' = any (roles));

-- 4. Every policy in public is for authenticated only.
-- Expected: every row has roles = {authenticated}. At least one policy per table except
-- app_notices needs select, insert, update or delete as listed in supabase/README.md.
select tablename, policyname, cmd, roles
from pg_policies
where schemaname = 'public'
order by tablename, cmd, policyname;

-- 5. anon holds no table-level privilege in public (tables and views).
-- Expected: 0 rows. This view does not report sequences or functions, and 5b covers columns.
select table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and grantee = 'anon';

-- 5b. anon holds no column privilege in public.
-- Expected: 0 rows.
select table_name, column_name, privilege_type
from information_schema.role_column_grants
where table_schema = 'public' and grantee = 'anon';

-- 6. PUBLIC holds no table privilege in public.
-- Expected: 0 rows.
select table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and grantee = 'PUBLIC';

-- 7. Table-level privileges of authenticated, to compare with the matrix in supabase/README.md.
-- role_table_grants lists only table-level privileges. UPDATE is granted per column (0004), so
-- it does not appear here; query 8 lists it.
-- Expected (no UPDATE row for any table): worlds delete, insert, select; world_layouts,
-- scenarios, source_files and world_backups delete, insert, select; anchor_transactions insert,
-- select; entities and relationships insert, select; scenario_results, impact_reports and
-- provenance_events delete, insert, select; verification_checks insert, select; app_notices
-- select only. No TRUNCATE, REFERENCES or TRIGGER privilege anywhere. Column privileges can also
-- be read from information_schema.column_privileges.
select table_name, string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public' and grantee = 'authenticated'
group by table_name
order by table_name;

-- 8. Column-level UPDATE grants of authenticated.
-- Expected: worlds (name, description, flow_types, import_status, dataset_hash, entity_count,
-- relationship_count), world_layouts (positions), scenarios (name, changes, flow_types),
-- anchor_transactions (receipt, block_number, confirmed_at), source_files (upload_state),
-- world_backups (upload_state). Never user_id, id, world_id or revision.
select table_name, string_agg(column_name, ', ' order by column_name) as updatable_columns
from information_schema.role_column_grants
where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'UPDATE'
group by table_name
order by table_name;

-- 9. No SECURITY DEFINER function in public.
-- Expected: 0 rows.
select p.proname as function_name
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef;

-- 10. The trigger functions and triggers exist (0005).
-- Expected: these 15 triggers, all enabled ('O'):
--   anchor_transactions_block_user_id_change, anchor_transactions_tx_guard,
--   entities_import_guard, relationships_import_guard,
--   scenarios_block_user_id_change, scenarios_bump_revision,
--   source_files_block_user_id_change, source_files_file_state_guard,
--   world_backups_block_user_id_change, world_backups_file_state_guard,
--   world_layouts_block_user_id_change, world_layouts_layout_versioning,
--   worlds_block_user_id_change, worlds_bump_revision, worlds_import_guard.
-- The definition of worlds_bump_revision must contain WHEN ((old.import_status = 'complete'::text)):
-- completing an upload does not bump the revision. No other trigger has a WHEN clause.
select c.relname as table_name, t.tgname as trigger_name, t.tgenabled as enabled,
       pg_get_triggerdef(t.oid) as definition
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and not t.tgisinternal
order by c.relname, t.tgname;

-- 11. No counting trigger and no quota-style function: look at every function body in public.
-- Expected: only world_import_guard counts rows, and only with count(*) filtered on world_id.
-- No function mentions user_id with count, and none is named like a quota or limit.
select p.proname as function_name,
       p.prosrc ~* 'count\s*\(' as counts_rows,
       p.prosrc ~* 'auth\.uid\s*\(' as mentions_auth_uid,
       p.proname ~* '(quota|limit|cap|max_)' as quota_like_name
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
order by p.proname;

-- 12. Foreign keys that set world_id to null on world delete (set null on one column).
-- Expected: provenance_events_world_owner_fkey and world_backups_world_owner_fkey, each with
-- confdeltype = 'n'. If your Postgres version rejected SET NULL (column), the fallback of
-- docs/p16-5-runbook.md 5.1 is in place instead. Then the two *_world_owner_fkey rows do not
-- appear, and two rows with the plain keys provenance_events_world_fkey and
-- world_backups_world_fkey (also 'n') appear instead. Update this comment with the fallback PR.
select conrelid::regclass as table_name, conname, confdeltype
from pg_constraint
where contype = 'f' and connamespace = 'public'::regnamespace and confdeltype = 'n'
order by 1;

-- 13. Storage buckets are private, with the limits and MIME types of 0006.
-- Expected: 2 rows. source-csv: public = false, file_size_limit 10485760, text/csv,
-- text/plain, application/vnd.ms-excel. backups: public = false, file_size_limit 50000000,
-- application/json, application/gzip. No other bucket is public.
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;

-- 14. Exactly three policies on storage.objects.
-- Expected: 3 rows, all roles = {authenticated}: "own files read" (select),
-- "own files insert" (insert), "own files delete" (delete). No update policy.
select policyname, cmd, roles
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by cmd, policyname;

-- 15. RLS is enabled on storage.objects.
-- Expected: rls_enabled = true.
select c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'storage' and c.relname = 'objects';

-- 16. No anon or PUBLIC table privilege on storage.objects or storage.buckets that this
-- project granted. Supabase manages default privileges here, so read the result, do not
-- assume. Expected: any anon row is explained by Supabase defaults and is not opened up by an
-- RLS policy (query 3 returns 0 rows, so RLS still denies).
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'storage' and table_name in ('objects', 'buckets') and grantee in ('anon', 'PUBLIC')
order by table_name, grantee, privilege_type;
