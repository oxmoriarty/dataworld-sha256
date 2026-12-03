-- Migration 0002: provenance events, anchor transactions, verification checks (design 4.2).
--
-- Apply order: after 0001_core_tables.sql, before 0003_files_and_notices.sql (see
-- supabase/README.md). Requires PostgreSQL 15 or later for `on delete set null (world_id)`.
-- On an older server use supabase/fallback/provenance_world_fk_fallback.sql instead of the
-- composite world foreign key below. That file is optional and is not applied by default.
--
-- RLS is enabled here at creation. Grants, policies and triggers come in later files.
-- Events, verification checks and (apart from the receipt) transactions are insert-only; that is
-- enforced by grants and triggers in P16.2, not here.

-- provenance_events ------------------------------------------------------------------------
create table if not exists public.provenance_events (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  world_id uuid,
  entity_key text,
  event_type text not null,
  schema_version integer not null default 1,
  -- Exact canonical string, byte for byte. text, not jsonb, so key order and whitespace survive.
  canonical_json text not null,
  salt text not null,
  event_hash text not null,
  created_at timestamptz not null default now(),
  constraint provenance_events_id_user_id_key unique (id, user_id),
  constraint provenance_events_user_hash_key unique (user_id, event_hash),
  -- Deleting the world nulls only world_id and keeps user_id (R-14.1 AC8). With world_id null
  -- the foreign key is not checked (MATCH SIMPLE), so the event stays owned by its user.
  constraint provenance_events_world_owner_fkey foreign key (world_id, user_id)
    references public.worlds (id, user_id) on delete set null (world_id),
  constraint provenance_events_type check (event_type in ('scenario_report', 'entity_state_change', 'dataset_snapshot')),
  constraint provenance_events_schema_version check (schema_version = 1),
  constraint provenance_events_entity_key_length check (entity_key is null or char_length(entity_key) between 1 and 200),
  constraint provenance_events_canonical_json_size check (octet_length(canonical_json) between 1 and 1048576),
  constraint provenance_events_salt_format check (salt ~ '^0x[0-9a-f]{64}$'),
  constraint provenance_events_hash_format check (event_hash ~ '^0x[0-9a-f]{64}$')
);
alter table public.provenance_events enable row level security;
create index if not exists provenance_events_user_created_idx on public.provenance_events (user_id, created_at);
create index if not exists provenance_events_world_idx on public.provenance_events (world_id) where world_id is not null;

-- anchor_transactions ----------------------------------------------------------------------
create table if not exists public.anchor_transactions (
  id uuid primary key,
  event_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  chain_id integer not null default 84532,
  contract_address text not null,
  submitter_address text not null,
  tx_hash text not null,
  submitted_at timestamptz not null default now(),
  receipt text not null default 'pending',
  -- true for a transaction imported by a restore (R-18.4). Insert-only: not in the UPDATE grant,
  -- and anchor_tx_guard rejects any change to it. The insert policy still requires receipt = 'pending'.
  restored boolean not null default false,
  block_number bigint,
  confirmed_at timestamptz,
  constraint anchor_transactions_chain_tx_user_key unique (chain_id, tx_hash, user_id),
  constraint anchor_transactions_event_owner_fkey foreign key (event_id, user_id)
    references public.provenance_events (id, user_id) on delete cascade,
  constraint anchor_transactions_chain check (chain_id = 84532),
  constraint anchor_transactions_contract_format check (contract_address ~ '^0x[0-9a-f]{40}$'),
  constraint anchor_transactions_submitter_format check (submitter_address ~ '^0x[0-9a-f]{40}$'),
  constraint anchor_transactions_hash_format check (tx_hash ~ '^0x[0-9a-f]{64}$'),
  constraint anchor_transactions_receipt check (receipt in ('pending', 'success', 'reverted', 'dropped')),
  constraint anchor_transactions_block_number check (block_number is null or block_number >= 0),
  constraint anchor_transactions_pending_unconfirmed check (receipt <> 'pending' or (block_number is null and confirmed_at is null))
);
alter table public.anchor_transactions enable row level security;
create index if not exists anchor_transactions_event_idx on public.anchor_transactions (event_id);
create index if not exists anchor_transactions_user_idx on public.anchor_transactions (user_id);

-- verification_checks (insert-only) --------------------------------------------------------
create table if not exists public.verification_checks (
  id uuid primary key,
  event_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  checked_at timestamptz not null default now(),
  chain_id integer not null default 84532,
  contract_address text not null,
  submitter_address text not null,
  block_number bigint not null,
  result text not null,
  onchain_timestamp bigint,
  -- true for a historical check imported by a restore (R-18.4). It is not a fresh verification, and
  -- restoring it does not re-verify anything on Base Sepolia. Immutable: the table has no UPDATE grant.
  restored boolean not null default false,
  constraint verification_checks_event_owner_fkey foreign key (event_id, user_id)
    references public.provenance_events (id, user_id) on delete cascade,
  constraint verification_checks_chain check (chain_id = 84532),
  constraint verification_checks_contract_format check (contract_address ~ '^0x[0-9a-f]{40}$'),
  constraint verification_checks_submitter_format check (submitter_address ~ '^0x[0-9a-f]{40}$'),
  constraint verification_checks_block_number check (block_number >= 0),
  constraint verification_checks_result check (result in ('match', 'mismatch', 'not_found')),
  constraint verification_checks_onchain_timestamp check (onchain_timestamp is null or onchain_timestamp >= 0)
);
alter table public.verification_checks enable row level security;
create index if not exists verification_checks_event_idx on public.verification_checks (event_id, checked_at);
create index if not exists verification_checks_user_idx on public.verification_checks (user_id);
