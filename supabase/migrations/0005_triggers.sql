-- Migration 0005: trigger functions and triggers (design 4.3, R-14.3, R-14.4).
--
-- Every function is plain plpgsql, SECURITY INVOKER (the default, written out), with an empty
-- search_path so every name is schema-qualified. No dynamic SQL, no DO block, no SECURITY DEFINER
-- (R-14.2 AC6). Each trigger body is in this file so the migration lint can read it.
--
-- Trigger functions are not callable through the API, and EXECUTE is revoked from the API roles
-- anyway. A trigger fires without the caller holding EXECUTE.
--
-- Triggers on one table fire in name order. The names below do not depend on each other.
--
-- There is no per-user counting trigger and no limit (R-14.5 AC1). The one row count in this
-- file is in world_import_guard. It compares the rows of ONE world with the counts the client
-- declared for that world (R-14.4 AC2). It is a completeness check, not an allowance.
-- The lint (scripts/lib/migrations.ts, WORLD_SCOPED_COUNTERS) rejects row counting everywhere and
-- allows it only in this named function, only as count(*) filtered on world_id, and only while the
-- function never mentions user_id or auth.uid().

-- 1. bump_revision: worlds (only once complete, see the trigger below) and scenarios.
create or replace function public.bump_revision() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end;
$$;

-- 2. layout_versioning: keeps one previous version of the layout for undo (design 5.9).
create or replace function public.layout_versioning() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.previous_positions := old.positions;
  new.previous_revision := old.revision;
  new.revision := old.revision + 1;
  new.updated_at := now();
  return new;
end;
$$;

-- 3. block_user_id_change: the owner of a row never changes.
create or replace function public.block_user_id_change() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'user_id cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- 4a. world_import_guard on entities and relationships (before insert):
-- rows are accepted only while the parent world is still uploading (R-14.3 AC1, R-14.4 AC1).
-- FOR SHARE locks the world row, so a concurrent completion waits for this insert and then
-- counts it.
create or replace function public.world_import_guard_rows() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  world_status text;
begin
  select w.import_status into world_status
    from public.worlds w
    where w.id = new.world_id and w.user_id = new.user_id
    for share;
  if not found then
    raise exception 'world not found' using errcode = '23503';
  end if;
  if world_status <> 'uploading' then
    raise exception 'world import is already complete' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- 4b. world_import_guard on worlds (before update): the import columns are final once the world
-- is complete, and the move from uploading to complete needs the actual row counts to equal the
-- declared counts and a dataset hash (R-14.3 AC1, R-14.4 AC2, AC4).
create or replace function public.world_import_guard() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actual_entities bigint;
  actual_relationships bigint;
begin
  if old.import_status = 'complete' then
    if new.import_status is distinct from old.import_status
      or new.entity_count is distinct from old.entity_count
      or new.relationship_count is distinct from old.relationship_count
      or new.dataset_hash is distinct from old.dataset_hash then
      raise exception 'import columns cannot change after the import is complete'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if new.import_status = 'complete' then
    select count(*) into actual_entities
      from public.entities e where e.world_id = old.id;
    select count(*) into actual_relationships
      from public.relationships r where r.world_id = old.id;
    if actual_entities <> new.entity_count or actual_relationships <> new.relationship_count then
      raise exception 'stored rows do not match the declared counts' using errcode = '23514';
    end if;
    if new.dataset_hash is null then
      raise exception 'dataset_hash is required to complete an import' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

-- 5. anchor_tx_guard: a transaction row changes once, from pending to a terminal receipt, and
-- only the receipt columns change (R-14.3 AC3).
create or replace function public.anchor_tx_guard() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.receipt <> 'pending' then
    raise exception 'a finished transaction cannot be updated' using errcode = '23514';
  end if;
  if new.receipt = 'pending' then
    raise exception 'receipt must move to a final value' using errcode = '23514';
  end if;
  if (to_jsonb(new) - 'receipt' - 'block_number' - 'confirmed_at')
    is distinct from (to_jsonb(old) - 'receipt' - 'block_number' - 'confirmed_at') then
    raise exception 'only the receipt columns can change' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- 6. file_state_guard: source_files and world_backups change only upload_state, from reserved to
-- uploaded (R-14.3 AC3). The one other change allowed is world_id set to null, which is the
-- foreign key action when a world is deleted (R-14.1 AC8). That action runs as an UPDATE and
-- fires this trigger.
create or replace function public.file_state_guard() returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (to_jsonb(new) - 'upload_state' - 'world_id')
    is distinct from (to_jsonb(old) - 'upload_state' - 'world_id') then
    raise exception 'only upload_state can change' using errcode = '23514';
  end if;
  if new.world_id is distinct from old.world_id and new.world_id is not null then
    raise exception 'world_id can only be cleared' using errcode = '23514';
  end if;
  if new.upload_state is distinct from old.upload_state
    and not (old.upload_state = 'reserved' and new.upload_state = 'uploaded') then
    raise exception 'upload_state can only move from reserved to uploaded' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.bump_revision() from public, anon, authenticated;
revoke all on function public.layout_versioning() from public, anon, authenticated;
revoke all on function public.block_user_id_change() from public, anon, authenticated;
revoke all on function public.world_import_guard_rows() from public, anon, authenticated;
revoke all on function public.world_import_guard() from public, anon, authenticated;
revoke all on function public.anchor_tx_guard() from public, anon, authenticated;
revoke all on function public.file_state_guard() from public, anon, authenticated;

-- The WHEN clause skips the bump while a world is still uploading, so completing the upload (the
-- uploading to complete update) leaves revision at 1. Every later update of a complete world
-- bumps. A client cannot slip a change past this: world_import_guard rejects complete back to
-- uploading, and revision and updated_at are not in the API roles' UPDATE grant.
create trigger worlds_bump_revision before update on public.worlds
  for each row when (old.import_status = 'complete') execute function public.bump_revision();
create trigger scenarios_bump_revision before update on public.scenarios
  for each row execute function public.bump_revision();

create trigger world_layouts_layout_versioning before update on public.world_layouts
  for each row execute function public.layout_versioning();

create trigger worlds_block_user_id_change before update on public.worlds
  for each row execute function public.block_user_id_change();
create trigger world_layouts_block_user_id_change before update on public.world_layouts
  for each row execute function public.block_user_id_change();
create trigger scenarios_block_user_id_change before update on public.scenarios
  for each row execute function public.block_user_id_change();
create trigger anchor_transactions_block_user_id_change before update on public.anchor_transactions
  for each row execute function public.block_user_id_change();
create trigger source_files_block_user_id_change before update on public.source_files
  for each row execute function public.block_user_id_change();
create trigger world_backups_block_user_id_change before update on public.world_backups
  for each row execute function public.block_user_id_change();

create trigger worlds_import_guard before update on public.worlds
  for each row execute function public.world_import_guard();
create trigger entities_import_guard before insert on public.entities
  for each row execute function public.world_import_guard_rows();
create trigger relationships_import_guard before insert on public.relationships
  for each row execute function public.world_import_guard_rows();

create trigger anchor_transactions_tx_guard before update on public.anchor_transactions
  for each row execute function public.anchor_tx_guard();

create trigger source_files_file_state_guard before update on public.source_files
  for each row execute function public.file_state_guard();
create trigger world_backups_file_state_guard before update on public.world_backups
  for each row execute function public.file_state_guard();
