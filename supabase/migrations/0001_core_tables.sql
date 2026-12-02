-- Migration 0001: world graph, layouts, scenarios, results and reports (design 4.2, R-14.1).
--
-- Apply order (forward-only, one file at a time, owner-applied, see supabase/README.md):
--   0001_core_tables.sql         this file: worlds, entities, relationships, world_layouts,
--                                scenarios, scenario_results, impact_reports
--   0002_provenance_tables.sql   provenance_events, anchor_transactions, verification_checks
--   0003_files_and_notices.sql   source_files, world_backups, app_notices
--   (P16.2 adds grants, policies and triggers; P16.3 adds Storage)
--
-- This file creates structure only and enables Row Level Security on every table, so that no
-- table is ever readable through the API before policies exist. Grants, policies and triggers
-- come in later files. Until then `authenticated` has no policy and sees no rows.
--
-- Size bounds on JSONB are technical safeguards, identical for every user. They are chosen far
-- below the request body size a hosted PostgREST/Kong gateway accepts. The exact platform
-- request limit is UNCONFIRMED (see supabase/README.md). They are not allowances.
-- There is no per-user count anywhere in this schema (R-14.5 AC1).

-- worlds -----------------------------------------------------------------------------------
create table if not exists public.worlds (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  description text,
  source_label text not null,
  is_synthetic boolean not null,
  schema_version integer not null default 1,
  flow_types text[] not null default '{}',
  entity_count integer not null default 0,
  relationship_count integer not null default 0,
  import_status text not null default 'uploading',
  dataset_hash text,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Lets child tables reference the owner together with the world (R-14.1 AC3).
  constraint worlds_id_user_id_key unique (id, user_id),
  constraint worlds_name_length check (char_length(name) between 1 and 120),
  constraint worlds_description_length check (description is null or char_length(description) <= 2000),
  constraint worlds_source_label_length check (char_length(source_label) between 1 and 200),
  constraint worlds_schema_version check (schema_version = 1),
  constraint worlds_counts_nonnegative check (entity_count >= 0 and relationship_count >= 0),
  constraint worlds_import_status check (import_status in ('uploading', 'complete')),
  constraint worlds_dataset_hash_format check (dataset_hash is null or dataset_hash ~ '^0x[0-9a-f]{64}$'),
  constraint worlds_revision_positive check (revision >= 1)
);
alter table public.worlds enable row level security;
create index if not exists worlds_user_created_idx on public.worlds (user_id, created_at);

-- entities ---------------------------------------------------------------------------------
create table if not exists public.entities (
  world_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,
  type text not null,
  type_label text not null,
  name text not null,
  description text,
  attributes jsonb not null default '{}'::jsonb,
  primary key (world_id, key),
  constraint entities_world_owner_fkey foreign key (world_id, user_id)
    references public.worlds (id, user_id) on delete cascade,
  constraint entities_key_length check (char_length(key) between 1 and 200),
  -- 1,000 characters is the CSV cell-length safeguard (design 5.10).
  constraint entities_type_length check (char_length(type) between 1 and 1000),
  constraint entities_type_label_length check (char_length(type_label) between 1 and 1000),
  constraint entities_name_length check (char_length(name) between 1 and 1000),
  constraint entities_description_length check (description is null or char_length(description) <= 1000),
  constraint entities_attributes_object check (jsonb_typeof(attributes) = 'object'),
  -- jsonb::text adds one space after each ':' and ',' (at most 2 * 200 columns = 400 bytes), so the
  -- bound is the importer's compact 8,192 bytes plus that padding (8,592). See supabase/README.md.
  constraint entities_attributes_size check (octet_length(attributes::text) <= 8592)
);
alter table public.entities enable row level security;
create index if not exists entities_world_type_idx on public.entities (world_id, type);
create index if not exists entities_user_idx on public.entities (user_id);

-- relationships ----------------------------------------------------------------------------
create table if not exists public.relationships (
  world_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null,
  source_key text not null,
  destination_key text not null,
  type text not null,
  type_label text not null,
  attributes jsonb not null default '{}'::jsonb,
  primary key (world_id, key),
  constraint relationships_world_owner_fkey foreign key (world_id, user_id)
    references public.worlds (id, user_id) on delete cascade,
  -- A relationship cannot point to an entity of another world (R-14.1 AC4).
  constraint relationships_source_fkey foreign key (world_id, source_key)
    references public.entities (world_id, key) on delete cascade,
  constraint relationships_destination_fkey foreign key (world_id, destination_key)
    references public.entities (world_id, key) on delete cascade,
  constraint relationships_key_length check (char_length(key) between 1 and 200),
  constraint relationships_type_length check (char_length(type) between 1 and 1000),
  constraint relationships_type_label_length check (char_length(type_label) between 1 and 1000),
  constraint relationships_attributes_object check (jsonb_typeof(attributes) = 'object'),
  -- jsonb::text adds one space after each ':' and ',' (at most 2 * 200 columns = 400 bytes), so the
  -- bound is the importer's compact 8,192 bytes plus that padding (8,592). See supabase/README.md.
  constraint relationships_attributes_size check (octet_length(attributes::text) <= 8592)
);
alter table public.relationships enable row level security;
create index if not exists relationships_world_source_idx on public.relationships (world_id, source_key);
create index if not exists relationships_world_destination_idx on public.relationships (world_id, destination_key);
create index if not exists relationships_user_idx on public.relationships (user_id);

-- world_layouts ----------------------------------------------------------------------------
-- One small row per world: only manually moved nodes, { "<entityKey>": [x, y] } (design 5.9).
-- previous_* hold the layout before the latest change; a trigger (P16.2) maintains them.
create table if not exists public.world_layouts (
  world_id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  positions jsonb not null default '{}'::jsonb,
  revision integer not null default 1,
  previous_positions jsonb,
  previous_revision integer,
  updated_at timestamptz not null default now(),
  constraint world_layouts_world_owner_fkey foreign key (world_id, user_id)
    references public.worlds (id, user_id) on delete cascade,
  constraint world_layouts_positions_object check (jsonb_typeof(positions) = 'object'),
  constraint world_layouts_positions_size check (octet_length(positions::text) <= 524288),
  constraint world_layouts_revision_positive check (revision >= 1),
  constraint world_layouts_previous_pair check ((previous_positions is null) = (previous_revision is null)),
  constraint world_layouts_previous_object check (previous_positions is null or jsonb_typeof(previous_positions) = 'object'),
  constraint world_layouts_previous_size check (previous_positions is null or octet_length(previous_positions::text) <= 524288),
  constraint world_layouts_previous_revision check (previous_revision is null or (previous_revision >= 1 and previous_revision < revision))
);
alter table public.world_layouts enable row level security;
create index if not exists world_layouts_user_idx on public.world_layouts (user_id);

-- scenarios --------------------------------------------------------------------------------
create table if not exists public.scenarios (
  id uuid primary key,
  world_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  changes jsonb not null default '[]'::jsonb,
  flow_types text[] not null default '{}',
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scenarios_id_user_id_key unique (id, user_id),
  -- Lets results and reports pin the scenario, its world and its owner together.
  constraint scenarios_id_world_user_key unique (id, world_id, user_id),
  constraint scenarios_world_owner_fkey foreign key (world_id, user_id)
    references public.worlds (id, user_id) on delete cascade,
  constraint scenarios_name_length check (char_length(name) between 1 and 120),
  constraint scenarios_changes_array check (jsonb_typeof(changes) = 'array'),
  constraint scenarios_changes_size check (octet_length(changes::text) <= 262144),
  constraint scenarios_revision_positive check (revision >= 1)
);
alter table public.scenarios enable row level security;
create index if not exists scenarios_world_created_idx on public.scenarios (world_id, created_at);
create index if not exists scenarios_user_idx on public.scenarios (user_id);

-- scenario_results (insert-only; recomputable, so an oversized result is simply not stored) --
create table if not exists public.scenario_results (
  id uuid primary key,
  scenario_id uuid not null,
  world_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  dataset_hash text not null,
  result jsonb not null,
  computed_at timestamptz not null default now(),
  constraint scenario_results_id_world_user_key unique (id, world_id, user_id),
  constraint scenario_results_scenario_fkey foreign key (scenario_id, world_id, user_id)
    references public.scenarios (id, world_id, user_id) on delete cascade,
  constraint scenario_results_dataset_hash_format check (dataset_hash ~ '^0x[0-9a-f]{64}$'),
  constraint scenario_results_result_object check (jsonb_typeof(result) = 'object'),
  constraint scenario_results_result_size check (octet_length(result::text) <= 1048576)
);
alter table public.scenario_results enable row level security;
create index if not exists scenario_results_scenario_idx on public.scenario_results (scenario_id, computed_at);
create index if not exists scenario_results_user_idx on public.scenario_results (user_id);

-- impact_reports (insert-only) -------------------------------------------------------------
create table if not exists public.impact_reports (
  id uuid primary key,
  scenario_result_id uuid not null,
  world_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  report jsonb not null,
  created_at timestamptz not null default now(),
  constraint impact_reports_result_fkey foreign key (scenario_result_id, world_id, user_id)
    references public.scenario_results (id, world_id, user_id) on delete cascade,
  constraint impact_reports_report_object check (jsonb_typeof(report) = 'object'),
  constraint impact_reports_report_size check (octet_length(report::text) <= 1048576)
);
alter table public.impact_reports enable row level security;
create index if not exists impact_reports_result_idx on public.impact_reports (scenario_result_id);
create index if not exists impact_reports_user_idx on public.impact_reports (user_id);
