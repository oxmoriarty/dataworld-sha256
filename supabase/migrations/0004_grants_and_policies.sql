-- Migration 0004: grants and Row Level Security policies (design 4.3, R-14.2, R-14.3, R-14.4).
--
-- Every table already has RLS enabled (0001 to 0003). This file adds the privileges and policies.
--   * `anon` (requests with the publishable key and no session) gets no privilege on any table.
--     Revoking is explicit because policies do not remove grants, and Supabase default privileges
--     may have granted them (R-14.2 AC3).
--   * `authenticated` gets only the operations in the design 4.3 matrix, nothing more. Tables
--     without an UPDATE grant are immutable for API roles (R-14.3). Where only some columns may
--     change, the UPDATE grant lists those columns.
--   * Every policy is `TO authenticated` and compares `(select auth.uid())` with `user_id`.
--     INSERT and UPDATE policies have WITH CHECK so `user_id` cannot be set to another user
--     (R-14.2 AC2, AC5).
--   * No DELETE grant on entities, relationships, anchor_transactions and verification_checks:
--     they are removed only by foreign key cascade, which runs as the table owner.
--   * INSERT policies on source_files, world_backups and anchor_transactions pin the start state
--     (`reserved`, `reserved`, `pending`), so reserve-then-upload and pending-only hold from the
--     first row (R-14.3 AC3, R-15.2). worlds pins `uploading` the same way.
--   * The world_import_guard_rows trigger (0005) takes `FOR SHARE` on the parent worlds row. That
--     needs the UPDATE privilege on worlds and a passing worlds_update policy. Do not narrow the
--     worlds UPDATE grant or policy without changing that trigger. P16.4 must cover a happy-path
--     import as `authenticated`.
--   * INSERT is table-wide, so a client can choose server-managed columns (revision, previous_*,
--     timestamps) of its own rows. This affects only the caller's own data and is accepted.
--   * No SECURITY DEFINER function, no per-user count, no limit (R-14.2 AC6, R-14.5 AC1).
--   * Triggers are in 0005_triggers.sql.

-- worlds
revoke all on public.worlds from anon;
revoke all on public.worlds from authenticated;
grant select, insert, update (name, description, flow_types, import_status, dataset_hash, entity_count, relationship_count), delete on public.worlds to authenticated;
create policy worlds_select on public.worlds for select to authenticated using ((select auth.uid()) = user_id);
create policy worlds_insert on public.worlds for insert to authenticated with check ((select auth.uid()) = user_id and import_status = 'uploading');
create policy worlds_update on public.worlds for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy worlds_delete on public.worlds for delete to authenticated using ((select auth.uid()) = user_id);

-- entities
revoke all on public.entities from anon;
revoke all on public.entities from authenticated;
grant select, insert on public.entities to authenticated;
create policy entities_select on public.entities for select to authenticated using ((select auth.uid()) = user_id);
create policy entities_insert on public.entities for insert to authenticated with check ((select auth.uid()) = user_id);

-- relationships
revoke all on public.relationships from anon;
revoke all on public.relationships from authenticated;
grant select, insert on public.relationships to authenticated;
create policy relationships_select on public.relationships for select to authenticated using ((select auth.uid()) = user_id);
create policy relationships_insert on public.relationships for insert to authenticated with check ((select auth.uid()) = user_id);

-- world_layouts
revoke all on public.world_layouts from anon;
revoke all on public.world_layouts from authenticated;
grant select, insert, update (positions), delete on public.world_layouts to authenticated;
create policy world_layouts_select on public.world_layouts for select to authenticated using ((select auth.uid()) = user_id);
create policy world_layouts_insert on public.world_layouts for insert to authenticated with check ((select auth.uid()) = user_id);
create policy world_layouts_update on public.world_layouts for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy world_layouts_delete on public.world_layouts for delete to authenticated using ((select auth.uid()) = user_id);

-- scenarios
revoke all on public.scenarios from anon;
revoke all on public.scenarios from authenticated;
grant select, insert, update (name, changes, flow_types), delete on public.scenarios to authenticated;
create policy scenarios_select on public.scenarios for select to authenticated using ((select auth.uid()) = user_id);
create policy scenarios_insert on public.scenarios for insert to authenticated with check ((select auth.uid()) = user_id);
create policy scenarios_update on public.scenarios for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy scenarios_delete on public.scenarios for delete to authenticated using ((select auth.uid()) = user_id);

-- scenario_results
revoke all on public.scenario_results from anon;
revoke all on public.scenario_results from authenticated;
grant select, insert, delete on public.scenario_results to authenticated;
create policy scenario_results_select on public.scenario_results for select to authenticated using ((select auth.uid()) = user_id);
create policy scenario_results_insert on public.scenario_results for insert to authenticated with check ((select auth.uid()) = user_id);
create policy scenario_results_delete on public.scenario_results for delete to authenticated using ((select auth.uid()) = user_id);

-- impact_reports
revoke all on public.impact_reports from anon;
revoke all on public.impact_reports from authenticated;
grant select, insert, delete on public.impact_reports to authenticated;
create policy impact_reports_select on public.impact_reports for select to authenticated using ((select auth.uid()) = user_id);
create policy impact_reports_insert on public.impact_reports for insert to authenticated with check ((select auth.uid()) = user_id);
create policy impact_reports_delete on public.impact_reports for delete to authenticated using ((select auth.uid()) = user_id);

-- provenance_events
revoke all on public.provenance_events from anon;
revoke all on public.provenance_events from authenticated;
grant select, insert, delete on public.provenance_events to authenticated;
create policy provenance_events_select on public.provenance_events for select to authenticated using ((select auth.uid()) = user_id);
create policy provenance_events_insert on public.provenance_events for insert to authenticated with check ((select auth.uid()) = user_id);
create policy provenance_events_delete on public.provenance_events for delete to authenticated using ((select auth.uid()) = user_id);

-- anchor_transactions
revoke all on public.anchor_transactions from anon;
revoke all on public.anchor_transactions from authenticated;
grant select, insert, update (receipt, block_number, confirmed_at) on public.anchor_transactions to authenticated;
create policy anchor_transactions_select on public.anchor_transactions for select to authenticated using ((select auth.uid()) = user_id);
create policy anchor_transactions_insert on public.anchor_transactions for insert to authenticated with check ((select auth.uid()) = user_id and receipt = 'pending');
create policy anchor_transactions_update on public.anchor_transactions for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- verification_checks
revoke all on public.verification_checks from anon;
revoke all on public.verification_checks from authenticated;
grant select, insert on public.verification_checks to authenticated;
create policy verification_checks_select on public.verification_checks for select to authenticated using ((select auth.uid()) = user_id);
create policy verification_checks_insert on public.verification_checks for insert to authenticated with check ((select auth.uid()) = user_id);

-- source_files
revoke all on public.source_files from anon;
revoke all on public.source_files from authenticated;
grant select, insert, update (upload_state), delete on public.source_files to authenticated;
create policy source_files_select on public.source_files for select to authenticated using ((select auth.uid()) = user_id);
create policy source_files_insert on public.source_files for insert to authenticated with check ((select auth.uid()) = user_id and upload_state = 'reserved');
create policy source_files_update on public.source_files for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy source_files_delete on public.source_files for delete to authenticated using ((select auth.uid()) = user_id);

-- world_backups
revoke all on public.world_backups from anon;
revoke all on public.world_backups from authenticated;
grant select, insert, update (upload_state), delete on public.world_backups to authenticated;
create policy world_backups_select on public.world_backups for select to authenticated using ((select auth.uid()) = user_id);
create policy world_backups_insert on public.world_backups for insert to authenticated with check ((select auth.uid()) = user_id and upload_state = 'reserved');
create policy world_backups_update on public.world_backups for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy world_backups_delete on public.world_backups for delete to authenticated using ((select auth.uid()) = user_id);

-- app_notices: the only table without user_id. Read-only for signed-in users, active rows only.
-- The administrator edits it in the dashboard or SQL editor (design 4.2, R-14.7 AC8).
revoke all on public.app_notices from anon;
revoke all on public.app_notices from authenticated;
grant select on public.app_notices to authenticated;
create policy app_notices_select on public.app_notices for select to authenticated using (active);
