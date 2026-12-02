-- Migration 0003: source file and backup metadata, administrator notices (design 4.2).
--
-- Apply order: after 0002_provenance_tables.sql (see supabase/README.md). Requires PostgreSQL 15
-- or later for `on delete set null (world_id)` on world_backups; on an older server use
-- supabase/fallback/provenance_world_fk_fallback.sql, which covers this table as well. That file
-- is optional and is not applied by default.
--
-- RLS is enabled here at creation. Grants, policies, triggers and the Storage buckets come in
-- later files. app_notices has no user_id: it holds no user data and is written only by the
-- project administrator in the dashboard or SQL editor.

-- source_files -----------------------------------------------------------------------------
-- A row is reserved before the upload (upload_state = 'reserved') and marked 'uploaded' after.
create table if not exists public.source_files (
  id uuid primary key,
  world_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role text not null,
  original_name text not null,
  size_bytes integer not null,
  sha256 text not null,
  storage_path text not null,
  upload_state text not null default 'reserved',
  created_at timestamptz not null default now(),
  constraint source_files_storage_path_key unique (storage_path),
  -- Prevents duplicate retained copies of the same file in one world.
  constraint source_files_world_sha256_key unique (world_id, sha256),
  constraint source_files_world_owner_fkey foreign key (world_id, user_id)
    references public.worlds (id, user_id) on delete cascade,
  constraint source_files_role check (role in ('entities', 'relationships', 'edge_list')),
  constraint source_files_name_length check (char_length(original_name) between 1 and 255),
  -- 10 MB matches the CSV import safeguard and the source-csv bucket limit.
  constraint source_files_size check (size_bytes between 1 and 10485760),
  constraint source_files_sha256_format check (sha256 ~ '^[0-9a-f]{64}$'),
  -- Path rule: <user_id>/<world_id>/<file_id>.csv (design 4.4).
  constraint source_files_path_format check (storage_path = user_id::text || '/' || world_id::text || '/' || id::text || '.csv'),
  constraint source_files_upload_state check (upload_state in ('reserved', 'uploaded'))
);
alter table public.source_files enable row level security;
create index if not exists source_files_user_idx on public.source_files (user_id);

-- world_backups ----------------------------------------------------------------------------
create table if not exists public.world_backups (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  world_id uuid,
  world_name text not null,
  size_bytes integer not null,
  sha256 text not null,
  storage_path text not null,
  upload_state text not null default 'reserved',
  created_at timestamptz not null default now(),
  constraint world_backups_storage_path_key unique (storage_path),
  -- Keeps the backup when the world is deleted: nulls only world_id, keeps user_id.
  constraint world_backups_world_owner_fkey foreign key (world_id, user_id)
    references public.worlds (id, user_id) on delete set null (world_id),
  constraint world_backups_name_length check (char_length(world_name) between 1 and 120),
  -- 50 MB is the free-plan file maximum (design 4.4); the bucket enforces the platform limit.
  constraint world_backups_size check (size_bytes between 1 and 52428800),
  constraint world_backups_sha256_format check (sha256 ~ '^[0-9a-f]{64}$'),
  -- Path rule: <user_id>/<backup_id>.dataworld.json or .dataworld.json.gz (design 4.4).
  constraint world_backups_path_format check (
    storage_path in (
      user_id::text || '/' || id::text || '.dataworld.json',
      user_id::text || '/' || id::text || '.dataworld.json.gz'
    )
  ),
  constraint world_backups_upload_state check (upload_state in ('reserved', 'uploaded'))
);
alter table public.world_backups enable row level security;
create index if not exists world_backups_user_created_idx on public.world_backups (user_id, created_at);
create index if not exists world_backups_world_idx on public.world_backups (world_id) where world_id is not null;

-- app_notices ------------------------------------------------------------------------------
create table if not exists public.app_notices (
  id uuid primary key default gen_random_uuid(),
  message text not null,
  severity text not null default 'info',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint app_notices_message_length check (char_length(message) between 1 and 1000),
  constraint app_notices_severity check (severity in ('info', 'warning'))
);
alter table public.app_notices enable row level security;
create index if not exists app_notices_active_idx on public.app_notices (created_at) where active;
