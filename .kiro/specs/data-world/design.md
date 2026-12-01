# Data World: Technical Design (Revision 2)

Status: DRAFT for review. Refers to requirement IDs in `requirements.md` and task IDs in `tasks.md`. No code, Supabase project, table, or contract exists yet. SQL and TypeScript shown here are illustrative design notes, not implementation, and have not been executed.

## 1. Stack

Versions were read from the npm registry on 2026-12-01. Nothing has been installed. P1.1 re-checks everything with a clean install, type-check, build and test run.

### 1.1 TypeScript decision

| Candidate | Evidence | Verdict |
|---|---|---|
| 7.0.2 (npm `latest`) | `typescript-eslint` 8.74.0 declares peer `typescript >=4.8.4 <6.1.0` | Rejected for now. Linting would be unsupported. |
| 6.0.3 (last 6.0.x) | Inside the `typescript-eslint` range. `viem` 2.58.8 needs `>=5.0.4`. No stack package found that excludes it. | **Selected**, pinned exactly. |
| 5.9.3 | Also supported | Fallback if a 6.0 incompatibility appears in P1.1. |

Re-evaluate TypeScript 7 when `typescript-eslint` supports it. The contracts workspace (Hardhat) has its own `package.json` and may use its own TypeScript pin.

### 1.2 Stack table

| Concern | Choice | Version seen | Notes and compatibility evidence |
|---|---|---|---|
| UI | React | 19.3.1 | |
| Language | TypeScript (strict) | 6.0.3 | See 1.1. |
| Runtime for tooling | Node.js 22 LTS | 22.x | Vite 8 needs `^20.19 \|\| >=22.12`. `@supabase/supabase-js` 2.120.0 declares `node >=22`. Vitest 5 peers `@types/node ^22 \|\| >=24`. |
| Build | Vite | 8.4.0 | |
| React plugin | @vitejs/plugin-react | 6.3.0 | Peer `vite ^8`. |
| Styling | Tailwind CSS + @tailwindcss/vite | 4.3.5 | Plugin peers include Vite 8. |
| Icons | lucide-react | 1.85.0 | Per-icon imports. |
| Graph rendering | @xyflow/react | 13.0.3 | Peers `react >=18`. |
| Layout | @dagrejs/dagre | to verify in P5.1 | Deterministic layered layout. ELK only if benchmarks fail. |
| CSV | papaparse (+ @types/papaparse 5.5.2) | 5.7.1 | Worker mode. |
| Backend platform | Supabase (free plan): Auth, Postgres, Storage | n/a | Via `@supabase/supabase-js` 2.120.0 (browser client, publishable key). |
| Local persistence | idb | 8.0.4 | Thin typed IndexedDB wrapper. |
| Offline app shell | vite-plugin-pwa (Workbox) | 2.0.0 | Peer `vite` includes `^8`, peers `workbox-build` and `workbox-window` `^7.4.1`. Runtime compatibility with Vite 8 is unverified, so P1.6 is a spike. Fallback: a small hand-written service worker. |
| Blockchain client | viem | 2.58.8 | Public/wallet clients, `simulateContract`, `keccak256`. |
| Wallet | EIP-1193 and EIP-6963 injected providers | n/a | MetaMask documented. No wallet SDK. |
| Tests | vitest 5.1.2, @testing-library/react 16.3.3, fast-check 4.11.0, fake-indexeddb 6.2.8, Playwright 1.65.1 | | Vitest peers `vite ^6.4 \|\| ^7 \|\| ^8`. |
| Contracts | Solidity (pinned 0.8.x, to select in P9.1), Hardhat 3.23.0 | | |
| Hardhat plugins | @nomicfoundation/hardhat-toolbox-viem 5.0.7 | | Its peers include `hardhat ^3.8.0`, `viem ^2.47.6`, hardhat-viem, ignition (+viem), verify, keystore, network-helpers, viem-assertions, node-test-runner. |
| Static analysis | Slither | | Run locally. |
| Database tooling | Supabase CLI (`supabase` 3.4.0 on npm) | | Optional. Migrations are plain SQL and can also be applied from the dashboard SQL editor (Q5). |
| Web deploy | Vercel (static) | | No server functions. |

### 1.3 Verified facts and sources (read 2026-12-01)

| Fact | Source |
|---|---|
| Free plan: 2 active projects, 500 MB database, 1 GB file storage, 5 GB egress, 50,000 monthly active users. Projects pause after 1 week of inactivity. | [Supabase pricing](https://supabase.com/pricing), [Supabase database-only cost FAQ](https://supabase.com/kb/faqs/platform/database-only-cost) |
| Storage max upload on the free plan is 50 MB per file. | [Storage upload limits](https://supabase.com/docs/guides/storage/uploads/file-limits) |
| Publishable (`sb_publishable_`) and secret (`sb_secret_`) keys replace `anon` and `service_role`. The legacy keys are being deprecated. | [Migrating to new API keys](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys) |
| Built-in auth email is limited to 2 messages per hour. Unless custom SMTP is set, Auth refuses to deliver to addresses outside the project team. | [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp), [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) |
| Enable RLS on every table in an exposed schema, and revoke default `anon` and `authenticated` grants where present because policies do not remove grants. Grants and RLS are both needed. | [Row Level Security](https://supabase.com/docs/guides/auth/row-level-security), [Securing your API](https://supabase.com/docs/guides/api/securing-your-api) |
| Wrapping `auth.uid()` in `(select ...)` lets Postgres evaluate it once per statement. | Supabase Advisor guidance, as described in community write-ups. Re-check in P15.2. |
| Hardhat 3: networks are `edr-simulated` or `http`; `chainType` may be `l1`, `op`, or `generic`; secrets use `configVariable`; encrypted storage via the keystore plugin; Ignition is the recommended deployment tool; Ledger is supported via a plugin; contract verification is a separate plugin step. | [Hardhat configuration](https://hardhat.org/docs/reference/configuration), [Configuration variables](https://hardhat.org/docs/guides/configuration-variables), [Deployment overview](https://hardhat.org/docs/guides/deployment), [Ignition with Ledger](https://hardhat.org/ignition/docs/guides/ledger) |

Content from search results was paraphrased. Base Sepolia chain id (84532), public RPC and explorer URLs are from my prior knowledge and are NOT yet verified. P9.1 verifies them against Base's documentation.

### 1.4 Libraries deliberately not used
wagmi, RainbowKit, WalletConnect (one wallet type suffices), Redux (small state), react-router, a UI kit, Zod (hand-written validators at boundaries; revisit if validation grows), `@supabase/ssr` (server-side rendering helpers, not needed for a static SPA), Supabase Realtime, Edge Functions, any ORM.

## 2. Architecture

### 2.1 System context

```
                     ┌───────────────────────── Browser (static SPA served by Vercel) ─────────────────────────┐
                     │                                                                                           │
  Anonymous ────────►│  UI (React)                                                                               │
  Signed-in user ───►│    │                                                                                      │
                     │    ▼                                                                                      │
                     │  State stores ──► Services ──► core (pure TS: graph, simulation, impact, events)          │
                     │                     │  │  │                                                               │
                     │                     │  │  └─► adapters/chain (viem) ──────────────► Base Sepolia RPC ──► Provenance contract │
                     │                     │  │                         ▲ wallet (EIP-1193/6963, MetaMask)       │
                     │                     │  └────► adapters/local (IndexedDB: cache, drafts, outbox) ◄─ Service worker (static assets only)
                     │                     │                  ▲ │                                                  │
                     │                     └────► services/sync ┘ ▼                                              │
                     │                           adapters/cloud (supabase-js, publishable key + user JWT)        │
                     └───────────────────────────────────┬───────────────────────────────────────────────────────┘
                                                         ▼  HTTPS
                                       Supabase (free plan): Auth, PostgREST over Postgres + RLS, Storage (private buckets)
```

No server code of our own. No Edge Functions. All authorization is enforced by Postgres RLS and Storage policies, never by the client.

### 2.2 Module boundaries (one-way dependencies)

```
 ui ──► state ──► services ──► core
                     │  │
                     │  ├──► adapters/cloud   (supabase-js; row mappers; repositories)
                     │  ├──► adapters/local   (idb; cache stores; outbox)
                     │  ├──► adapters/chain   (viem; wallet; anchor; verify)
                     │  └──► adapters/csv, adapters/layout, adapters/flow
 services/sync ──► adapters/cloud + adapters/local   (the only module that talks to both)
```

```
src/
  core/                  # pure TS: no React, viem, supabase, idb, papaparse, DOM, network
    model/ graph/ ingest/ simulation/ impact/ events/ backup/  (backup: format types, build, validate, hash)
  adapters/
    cloud/               # supabase client, auth wrapper, repositories, row mappers, storage
    local/               # IndexedDB schema, per-user databases, repositories, outbox store
    chain/               # chain config, wallet, publicClient, anchor, verify, errors
    csv/ layout/ flow/
  services/
    sync/                # outbox runner, pull, conflict rules, status
    session/             # auth state, user namespace switch, sign-out cleanup
    worldService.ts      # facade: list/open/save worlds across cloud, cache, draft, sample
    provenanceService.ts # create event, persist-before-sign, submit, verify, derive status
    backupService.ts
  app/                   # React views, components, hooks, stores
  data/sample/           # sample CSVs (synthetic)
contracts/               # separate Hardhat 3 package: sources, tests, ignition modules, deployments/
supabase/
  migrations/            # ordered SQL files: schema, RLS, grants, triggers, storage
  tests/                 # RLS and storage access tests (R-19.1)
```

Enforced rules: dependency test blocks forbidden imports in `core/**` (R-3.1). `adapters/cloud` and `adapters/local` expose the same repository interfaces (`WorldRepository`, `ScenarioRepository`, `ProvenanceRepository`, and so on) defined in `services`. Only `services/sync` is allowed to import both. UI code never imports `supabase-js` or `idb`.

### 2.3 Where each record type lives (R-1.2 AC1)

| Record | Primary (cloud) | Local role | Notes |
|---|---|---|---|
| Sample world | none (bundled) | read-only static assets in app cache | Available signed out. |
| World metadata | `worlds` | cache + outbox | |
| Entities, relationships | `entities`, `relationships` | cache; draft (unsynced) | Write-once per world. |
| Layout | `world_layouts` | cache + outbox | |
| Scenario | `scenarios` | cache + outbox | |
| Scenario result | `scenario_results` | cache + outbox | |
| Impact report | `impact_reports` | cache + outbox | |
| Provenance event | `provenance_events` | cache + outbox | Private. Includes salt. |
| Anchor transaction | `anchor_transactions` | cache + outbox | |
| Verification check | `verification_checks` | cache + outbox | |
| Original CSV | Storage `source-csv` + `source_files` | none (original is in the import flow only) | Opt-in. |
| Backup file | Storage `backups` + `world_backups` | none | Optional. Download-to-disk is the primary backup. |
| Import in progress | none | IndexedDB: the signed-in user's database, or the anonymous database when signed out | Discarded after 24 hours. Purged with the user's data at sign-out. |
| Draft world | none | IndexedDB (anonymous database when signed out [Q3]) | Until saved to cloud. |
| Session | Supabase Auth | supabase-js stores the session in browser storage | |
| Outbox | none | IndexedDB | |

## 3. Application design

### 3.1 State
Small context stores with `useSyncExternalStore` (no state library unless boilerplate grows, decided in P1.4): `SessionStore`, `WorldStore` (list of worlds with location and sync state, active world), `ScenarioStore`, `ViewStore`, `ProvenanceStore`, `WalletStore`, `SyncStore`. The core graph is immutable. Scenario results are derived: `simulate(world, disruptions, options)`.

### 3.2 Navigation
Single-page app, hash URLs, left rail: Dashboard, Explorer, Import, Scenario Lab, Reports, Provenance, Verify (standalone, always available), Backup & Data, Account. A world switcher in the header lists: bundled sample, cloud worlds (with sync badge), local drafts. A global sync indicator and wallet chip sit in the header.

### 3.3 Explorer screen
Centre canvas. Top bar: search, filters, fit, compare, sync indicator, wallet chip. Left: legend and filters. Right: inspector. Bottom drawer: scenario summary strip.

### 3.4 Visual language
Dark neutral canvas (slate 900 to 950), blue accent, white light theme. Nodes: rounded rectangle, Lucide icon per type, type colour stripe, state badge. Entity states: disrupted (red ring, power-off icon), affected (amber dashed ring, alert icon), retains alternative (blue dot, git-branch icon). Sync states: icon plus text. Provenance statuses: icon plus text.

## 4. Data model

### 4.1 Core types (TypeScript, independent of any adapter)

```ts
interface Entity { key: string; type: string; typeLabel: string; name: string; description?: string; attributes: Record<string,string>; }
interface Relationship { key: string; type: string; typeLabel: string; source: string; destination: string; attributes: Record<string,string>; }
interface World { id: string; name: string; description?: string; sourceLabel: string; isSynthetic: boolean; schemaVersion: 1;
  flowTypes: string[]; entities: Entity[]; relationships: Relationship[]; datasetHash?: Hex; createdAt: number; revision: number; }
interface Scenario { id: string; worldId: string; name: string; changes: {kind:'set_state'; entityKey:string; state:'offline'}[]; flowTypes: string[]; revision: number; }
interface ScenarioResult { id: string; scenarioId: string; datasetHash: Hex; computedAt: number; /* disrupted, affected[], affectedRelationships[], substitutes[], diff, assumptions[], limitations[] */ }
interface ProvenanceEvent { id: string; type: 'scenario_report'|'entity_state_change'|'dataset_snapshot'; worldId: string|null; entityKey?: string;
  schemaVersion: 1; canonicalJson: string; salt: Hex; eventHash: Hex; createdAt: number;
  transactions: AnchorTx[]; verifications: VerificationCheck[]; }
interface AnchorTx { id: string; txHash: Hex; chainId: 84532; contract: Address; submitter: Address; submittedAt: number; receipt: 'pending'|'success'|'reverted'|'dropped'; blockNumber?: string; restored?: boolean; }
interface VerificationCheck { id: string; checkedAt: number; chainId: 84532; contract: Address; submitter: Address; blockNumber: string; result: 'match'|'mismatch'|'not_found'; onchainTimestamp?: string; }
```

The World never holds scenario state. Entity operational state in a scenario is `operational` (baseline), `offline` (disrupted, scenario only) or derived `affected`/`retains path`. Keys are strings from the source data. Attribute maps are created with null prototypes.

### 4.2 Supabase schema (proposed; not created)

All tables are in `public`. Every table: `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`. Times are `timestamptz default now()`. Hex strings are lower-case `0x` prefixed and checked by regex.

**worlds**
| Column | Type | Notes |
|---|---|---|
| id | uuid pk | Client-generated UUID so offline creation works. |
| user_id | uuid | `unique (id, user_id)` so children can reference both. |
| name | text | 1 to 120 chars. |
| description | text null | up to 2,000 chars |
| source_label | text | e.g. "CSV import" or "Sample copy" |
| is_synthetic | boolean | |
| schema_version | int | 1 |
| flow_types | text[] | |
| entity_count, relationship_count | int | Declared counts, verified when completing import. |
| import_status | text | `uploading` or `complete`. |
| dataset_hash | text null | Set when complete. Recomputed and compared by the client on load. |
| revision | int | Starts 1, incremented by a trigger on each update. |
| created_at, updated_at | timestamptz | |

**entities**: `world_id`, `user_id`, `key text` (1 to 200), `type text`, `type_label text`, `name text`, `description text null`, `attributes jsonb default '{}'` with checks `jsonb_typeof = 'object'` and serialized size at most 8 KB. PK `(world_id, key)`. FK `(world_id, user_id)` → `worlds(id, user_id)` on delete cascade. Index `(world_id, type)`.

**relationships**: `world_id`, `user_id`, `key text`, `source_key text`, `destination_key text`, `type`, `type_label`, `attributes jsonb`. PK `(world_id, key)`. FKs: `(world_id, user_id)` → worlds; `(world_id, source_key)` → `entities(world_id, key)` on delete cascade; `(world_id, destination_key)` likewise. Indexes `(world_id, source_key)`, `(world_id, destination_key)`.

**world_layouts**: `world_id` pk (FK with user_id, cascade), `user_id`, `positions jsonb` (`{ "<entityKey>": [x, y] }`, size-checked), `revision int`, `updated_at`. One small row per world. Not part of the immutable graph, so it does not break the "relational, not one JSON document" rule.

**scenarios**: `id uuid pk`, `world_id`, `user_id`, `name`, `changes jsonb`, `flow_types text[]`, `revision`, `created_at`, `updated_at`. FK to worlds, cascade.

**scenario_results**: `id uuid pk`, `scenario_id` (FK cascade), `world_id`, `user_id`, `dataset_hash`, `result jsonb` (size-checked), `computed_at`. Insert-only.

**impact_reports**: `id uuid pk`, `scenario_result_id` (FK cascade), `world_id`, `user_id`, `report jsonb` (size-checked), `created_at`. Insert-only.

**provenance_events**: `id uuid pk`, `user_id`, `world_id uuid null` (composite FK `(world_id, user_id)` → `worlds(id, user_id)` with `on delete set null (world_id)`, which nulls only the world column and keeps `user_id`. The column-list form of `SET NULL` needs PostgreSQL 15 or later. P15.2 confirms the Supabase project's Postgres version and, if unsupported, uses a plain FK on `world_id` plus an owner-consistency trigger), `entity_key text null`, `event_type text` (check in the three types), `schema_version int`, `canonical_json text`, `salt text` (regex), `event_hash text` (regex), `created_at`. `unique (user_id, event_hash)`. **No UPDATE grant.**
The database cannot recompute Keccak-256, so the client verifies `event_hash = keccak256(canonical_json)` before insert and on every load. A mismatch on load is shown as a data-integrity error.

**anchor_transactions**: `id uuid pk`, `event_id` (FK cascade), `user_id`, `chain_id int check (chain_id = 84532)`, `contract_address text`, `submitter_address text`, `tx_hash text`, `submitted_at`, `receipt text` (`pending` | `success` | `reverted` | `dropped`), `block_number bigint null`, `confirmed_at null`. `unique (chain_id, tx_hash, user_id)`. A trigger allows UPDATE only while `receipt = 'pending'` and only to a terminal value, and only the receipt columns.

**verification_checks**: `id uuid pk`, `event_id` (FK cascade), `user_id`, `checked_at`, `chain_id`, `contract_address`, `submitter_address`, `block_number bigint`, `result text` (`match` | `mismatch` | `not_found`), `onchain_timestamp bigint null`. Insert-only.

**source_files**: `id uuid pk`, `world_id` (FK cascade), `user_id`, `role` (`entities` | `relationships` | `edge_list`), `original_name text`, `size_bytes int` (max 10 MB), `sha256 text`, `storage_path text unique`, `created_at`. Unique `(world_id, sha256)` to prevent duplicates.

**world_backups**: `id uuid pk`, `user_id`, `world_id uuid null` (set null on world delete), `world_name text`, `size_bytes int` (max 40 MB), `sha256`, `storage_path text unique`, `created_at`.

There is no `profiles` table, no email column, and no wallet-address-to-user mapping outside event and transaction rows.

### 4.3 Grants, RLS and triggers

Policy pattern for each table (illustrative):

```sql
alter table public.worlds enable row level security;
revoke all on public.worlds from anon;            -- explicit, because policies do not remove grants
revoke all on public.worlds from authenticated;   -- then grant only what is needed
grant select, insert, update, delete on public.worlds to authenticated;
create policy worlds_select on public.worlds for select to authenticated using ((select auth.uid()) = user_id);
create policy worlds_insert on public.worlds for insert to authenticated with check ((select auth.uid()) = user_id);
create policy worlds_update on public.worlds for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy worlds_delete on public.worlds for delete to authenticated using ((select auth.uid()) = user_id);
```

Per-table privileges for `authenticated` (anon gets none anywhere):

| Table | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| worlds | yes | yes | yes (name, description, flow_types, import_status, dataset_hash, counts while uploading) | yes |
| entities | yes | yes (only while world `uploading`) | no | via cascade only (no direct delete; world delete) |
| relationships | yes | yes (only while world `uploading`) | no | via cascade only |
| world_layouts | yes | yes | yes | yes |
| scenarios | yes | yes | yes (revision check) | yes |
| scenario_results | yes | yes | no | yes |
| impact_reports | yes | yes | no | yes |
| provenance_events | yes | yes | no | yes |
| anchor_transactions | yes | yes | yes (receipt columns, pending only) | via cascade |
| verification_checks | yes | yes | no | via cascade |
| source_files | yes | yes | no | yes |
| world_backups | yes | yes | no | yes |

Cascade deletes run as the table owner, so denying direct DELETE on entities and relationships does not block world deletion.

Triggers (all `SECURITY INVOKER` unless noted; each has tests):
1. `bump_revision`: before update on worlds, scenarios, world_layouts: `revision = old.revision + 1`, `updated_at = now()`.
2. `block_user_id_change`: before update, reject changes to `user_id`.
3. `world_import_guard`: before insert on entities and relationships, require the parent world to be `uploading`; before update on worlds, allow `uploading` → `complete` only if actual counts equal declared counts; reject `complete` → anything else for the import columns.
4. `anchor_tx_guard`: restrict transaction updates as described above.
5. `quota_guard`: before insert on worlds, entities, relationships, scenarios, provenance_events, source_files, world_backups: count the caller's rows (RLS makes this the caller's own rows) and reject over the limit with a clear error code. Limits come from a SQL constants function that a test compares to the TypeScript constants (R-14.5 AC3).

`SECURITY DEFINER` functions: at most one, `delete_my_account()` **[PENDING Q4]**: `set search_path = ''`, deletes from `auth.users` where `id = auth.uid()` (cascade removes app data), `revoke execute ... from public, anon`, `grant execute ... to authenticated`. Storage objects must be removed beforehand through the Storage API, because Storage objects are not removed by database cascades.

### 4.4 Storage buckets and policies

| Bucket | public | file_size_limit | allowed_mime_types | Path |
|---|---|---|---|---|
| `source-csv` | false | 10 MB | `text/csv`, `text/plain`, `application/vnd.ms-excel` | `<user_id>/<world_id>/<file_id>.csv` |
| `backups` | false | 40 MB | `application/json`, `application/gzip` | `<user_id>/<backup_id>.dataworld.json[.gz]` |

Policies on `storage.objects` (illustrative):

```sql
create policy "own files read" on storage.objects for select to authenticated
  using (bucket_id in ('source-csv','backups') and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own files insert" on storage.objects for insert to authenticated
  with check (bucket_id in ('source-csv','backups')
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (exists (select 1 from public.source_files f where f.storage_path = name and f.user_id = (select auth.uid()))
      or exists (select 1 from public.world_backups b where b.storage_path = name and b.user_id = (select auth.uid()))));
create policy "own files delete" on storage.objects for delete to authenticated
  using (bucket_id in ('source-csv','backups') and (storage.foldername(name))[1] = (select auth.uid())::text);
-- no UPDATE policy: no overwrite, no upsert; no policy for anon.
```

The insert policy ties every upload to a pre-created metadata row ("reserve then upload"), so the per-user quotas in `quota_guard` also bound Storage use. The exact helper functions and policy shapes are validated against Storage documentation in P15.7 before use. The `public.*` metadata tables must be readable by the policy evaluator, which runs as the caller, so the existing owner-select policies are sufficient.

Retained CSV flow: insert `source_files` row (reserve) → upload object → on failure, delete the row (reconciliation job in R-15.5 handles leftovers). Download: authenticated `download()` (no public URLs). A SHA-256 is computed client-side; duplicates are skipped via the unique `(world_id, sha256)`.

### 4.5 Row/object mapping
`adapters/cloud/mappers.ts` converts between core types and rows (`toRows(world)` / `fromRows(rows)`), with runtime validation of every row read (types, key lengths, hex formats). Failures produce typed `DataIntegrityError`s. Round-trip property tests apply (R-3.2 AC4).

## 5. Local cache and synchronization

### 5.1 IndexedDB layout
Database name: `dataworld:<userId>` for signed-in users (including that user's import-in-progress state), `dataworld:anon` for signed-out drafts [Q3] and signed-out import-in-progress state. Stores:

`worlds`, `entities` (key `[worldId, key]`), `relationships`, `layouts`, `scenarios`, `scenarioResults`, `reports`, `events`, `transactions`, `verifications`, `outbox`, `meta` (schema version, last pull time per world, sync diagnostics).

Every cached record stores the server `revision` and `updated_at` it was last confirmed at, and a `dirty` flag if there are unsynced local changes. Draft worlds live in the same stores with `location: 'draft'`.

### 5.2 Outbox
Each operation: `{ id, seq, userId, worldId, kind, payload, baseRevision?, state: 'queued'|'in_progress'|'failed'|'quarantined', attempts, nextAttemptAt, lastError, createdAt }`.

Closed set of kinds and their idempotent cloud behaviour:

| Kind | Cloud call | Idempotency |
|---|---|---|
| `world.create` | insert `worlds` row with `import_status='uploading'` | primary key = client UUID; ignore duplicate |
| `world.upload_entities` (chunk n) | insert up to 500 `entities` rows | primary key `(world_id,key)`; ignore duplicates |
| `world.upload_relationships` (chunk n) | insert up to 500 `relationships` rows | same |
| `world.complete` | update `import_status='complete'`, `dataset_hash`, counts | repeatable; DB checks counts |
| `world.update_meta` | update name, description, flow types with `where revision = base` | revision check |
| `world.delete` | delete world | deleting a missing row succeeds |
| `layout.save` | upsert `world_layouts` | last write wins |
| `scenario.upsert` | insert, or update with `where revision = base` | UUID + revision |
| `scenario.delete` | delete | |
| `result.insert`, `report.insert` | insert, ignore duplicate id | |
| `event.insert` | insert, ignore duplicate id; checks unique `(user_id, event_hash)` | |
| `tx.insert`, `tx.update_receipt` | insert / terminal-only update | unique tx hash |
| `verification.insert` | insert, ignore duplicate id | |
| `event.delete`, `file.upload`, `file.delete`, `backup.upload`, `backup.delete` | as named | |

Ordering: operations are processed in `seq` order per world. A world's `world.create` and uploads precede all other operations for that world. Operations for different worlds are independent. A failed operation blocks later operations only if they depend on it (same world and dependent kind).

### 5.3 Push, pull, triggers
- **Push:** under a Web Lock named `dataworld-sync:<userId>`, take the next runnable operation, send it, delete it on success, update the cached record's `revision` from the response.
- **Pull:** after push. Fetch worlds list (id, revision, updated_at, import_status, counts, dataset_hash), then per world compare against the cache. Entities and relationships are fetched once (paged 1,000 rows, ordered by key), because they are immutable. Scenarios, layouts, events, transactions, and verifications are fetched where `updated_at` is later than the stored per-table marker for that world, plus an ID listing to detect deletions (small sets by quota). Results and reports are fetched on demand when opened and then cached.
- **Triggers:** sign-in, `online` event, `visibilitychange` after 60 s, debounced local change, manual "Sync now". No Realtime.

### 5.4 Conflict rules (R-17.4)
| Class | Rule |
|---|---|
| Immutable rows | Duplicate id and equal content: ignore. Duplicate id and different content: `DataIntegrityError`, surfaced, never overwritten. |
| Append-only facts | Union. Receipt status monotonic from `pending` to terminal. |
| `worlds` metadata, `scenarios` | Optimistic revision check. On failure: fetch the cloud row, show both, user picks keep mine or use cloud. Scenarios also allow keep both. |
| `world_layouts` | Last write wins. |
| Provenance status | Not stored. Always derived (5.6). |
| Deleted in cloud, pending local ops | Hold ops, notify, offer export or discard. |

### 5.5 Failure recovery (R-17.5)
- Transient: backoff 1 s, 2 s, 4 s … capped at 5 minutes with jitter, reset on success or on `online`.
- Authentication: pause, status `needs attention: sign in again`. Operations are tagged with the user id and run only for that same user.
- Permanent: mark `failed`, show the reason, allow retry, discard (with confirmation), or export backup.
- Uploading worlds: on each sync, a world in `uploading` state with no queued operations either gets its remaining chunks enqueued (if the local copy exists) or is deleted if older than 24 hours and unrecoverable.
- Paused or unreachable Supabase: a health probe is not needed. Failures of the first request after `online` yield `cloud_unavailable`.
- Corrupt outbox record: moved to `quarantined`, listed in the diagnostics panel.
- Persistent storage and quota handling per R-16.6.

### 5.6 Status derivation (provenance)
```
deriveStatus(event):
  txs = event.transactions
  latestCheck = last(event.verifications by checkedAt)
  if latestCheck?.result === 'match'                      -> 'verified' (with time and block)
  if latestCheck?.result === 'mismatch' | 'not_found'     -> that result shown alongside tx status
  if any tx.receipt === 'success'                         -> 'confirmed'
  if any tx.receipt === 'pending'                         -> 'submitted'
  if txs.length > 0 and all terminal-failed               -> 'failed'
  else                                                    -> 'local'
Restored transactions (restored = true) cap at 'submitted' until a receipt read in this environment (R-18.4).
A verification check marked restored is shown as historical and never as 'verified'.
```
`verified` is created only by `verifyEvent()` returning `match` (R-8.7).

### 5.7 Offline app shell
Workbox (via vite-plugin-pwa) precaches built assets and the sample CSVs with a versioned manifest. Navigation requests fall back to the cached `index.html`. Runtime caching rules exclude every request to the Supabase host, the RPC host, and any `/auth/` path. Update flow: "new version ready" toast; never auto-reload during sync. A test asserts there are no runtime caching routes for the Supabase or RPC hosts.

### 5.8 Sign-out and user switching
`SessionStore` owns the active user id. On sign-out: if outbox non-empty, show dialog (export backup, sign out anyway, cancel). After confirmation, close and delete the user's IndexedDB database (default) or keep it (option). On sign-in of a different user, open that user's database. Cross-tab: a `BroadcastChannel` informs other tabs to reload session state.

## 6. Ingestion pipeline

```
File ─► guards (size, type) ─► Papa Parse (worker) ─► rows
     ─► user-confirmed ColumnMapping ─► normalize ─► validate ─► IssueList
     ─► buildWorld ─► preview (state in the active user's IndexedDB, or the anonymous one) ─► confirm
         ├─ signed in:  save to user cache + enqueue world upload (+ optional source file upload)
         └─ signed out: save as local draft [Q3]
```

- Limits: 10 MB, 50,000 rows, 1,000 characters per cell (truncate with warning), 200 columns, key 200 characters, attributes 8 KB per row. Cloud save has stricter limits (R-14.5).
- Papa config: `skipEmptyLines: 'greedy'`, header mode controlled by mapping step, `dynamicTyping: false` so ids like `007` survive.
- If Papa's built-in worker does not bundle under Vite 8, use a module worker that calls Papa (decided in P3.3).
- Export sanitizes formula-leading characters.

Sample dataset (R-2.7): about 50 entities in layers, all fictional, with designed conditions (dual-source battery path, single-source camera path, 5+ hop path). A test lists hand-computed outcomes for several disruptions.

## 7. Graph and algorithms

`GraphIndex` built once per world: `out`, `in` maps keyed by entity key, sorted for determinism. Flow filtering is a predicate. All traversals are iterative.

| Algorithm | Use | Complexity |
|---|---|---|
| Multi-source forward BFS with parent pointers | Affected set, hops, shortest dependency path | O(V+E) |
| BFS from source entities excluding disrupted | "Retains upstream path" for all entities in one pass | O(V+E) |
| Substitute candidates | Same-type siblings feeding the same direct downstream entity | O(deg) |
| Weak components | Before/after comparison | O(V+E) |
| Cycle detection (iterative DFS) | Warning, layout fallback | O(V+E) |
| Kahn's topological layering | Layout and tests | O(V+E) |
| Unweighted shortest path | Inspector | O(V+E) |

Semantics boundary: results are connectivity facts. No quantities, AND/OR component dependencies, or time. A single constants module supplies the limitations text used by UI and reports (R-6.7).

## 8. Visualization adapter
`adapters/flow` is a pure function `(world, viewState, scenarioResult|null) → nodes, edges`. dagre `rankdir: 'LR'` with fixed node dimensions and id-ordered input. Manual positions override and persist through `layout.save`. Performance tools: `onlyRenderVisibleElements`, memoized nodes, edge labels hidden below a zoom threshold, minimap off above 1,000 nodes, class-based restyling for selection. Targets and benchmarks per R-4.10.

## 9. Impact report
`buildReport(world, scenario, result)` is pure. Template-based plain-language summary with a glossary. Renderers: React view, Markdown, JSON, print CSS. Saved reports are stored in `impact_reports` and linked to the stored `scenario_results` row.

## 10. Blockchain design

### 10.1 Contract
```solidity
// Illustrative interface only; not an implementation.
contract ProvenanceRegistry {
    error ZeroHash();
    error AlreadyAnchored(address submitter, bytes32 eventHash);
    event EventAnchored(address indexed submitter, bytes32 indexed eventHash, uint64 timestamp);
    function anchor(bytes32 eventHash) external;
    function getAnchor(address submitter, bytes32 eventHash) external view returns (bool exists, uint64 timestamp);
}
```
Storage `mapping(address => mapping(bytes32 => uint64))`, timestamp 0 means unset. Per-submitter keying (approved) prevents front-running of a pending hash and squatting. Duplicates by the same submitter revert, so the first timestamp cannot change. No owner, pause, upgrade, payable function, or external call. Public data: event hash, submitter, block time, plus normal transaction information. A rogue submitter can anchor a hash of fabricated data. Verification therefore reports the submitter and does not claim the data is true (R-10.2).

### 10.2 Tooling and deployment (Hardhat 3)
- Contracts workspace: Hardhat 3 with `@nomicfoundation/hardhat-toolbox-viem`. Tests use Hardhat's simulated network with `chainType: 'op'` (R-11.1 AC6) and the Solidity or node test runner that the toolbox provides. P9.1 confirms which runner and how the viem helpers are used.
- Network entry for Base Sepolia: `type: 'http'`, `chainType: 'op'`, `chainId` set so Hardhat validates the target, `url: configVariable('BASE_SEPOLIA_RPC_URL')`, and `accounts` from a keystore-backed `configVariable` or a hardware wallet.
- Deployment: Hardhat Ignition module. **The user runs it.** Secrets are managed by the user through the Hardhat keystore (encrypted) or a Ledger. The agent never receives them (R-11.2 AC1).
- After the user reports the address and transaction hash, a verification script (read-only, in the repo) checks the transaction, receipt, contract address, chain id and runtime bytecode on a public RPC. Only if every check passes does `deployments/base-sepolia.json` get written from the script's output (R-11.2 AC3 and AC4).
- Source verification: a separate optional task using the Hardhat verify plugin. It is not on the critical path and whether an API key is needed is checked at that time (R-11.3).
- The app reads `VITE_REGISTRY_ADDRESS` and `VITE_BASE_RPC_URL` (both public). No secret has a `VITE_` prefix.

### 10.3 Client modules (`adapters/chain`)
`chainConfig`, `wallet` (EIP-6963, connect on click only, `ensureChain`, event listeners), `publicClient` (viem `http` transport; also the source of truth for receipts), `anchor` (precheck → simulate → write → persist tx → wait receipt), `verify` (recompute → read → compare), `errors` (maps wallet and RPC errors to user-facing errors).

### 10.4 Persist-before-sign flow
```
1. Build payload (core/events), generate salt, canonicalize, hash   [client, no network]
2. Save event row to Supabase (or outbox if offline)
3. UI: "Saved to your account" appears only after step 2 reached the server
4. User clicks Submit (disabled until step 3; also disabled when offline or wrong chain)
5. precheck: contract configured, getCode non-empty, wallet chain 84532
6. simulateContract(anchor(hash))     -> surfaces AlreadyAnchored without sending
7. wallet signs and broadcasts        -> txHash
8. Immediately write tx fact (receipt='pending'): to Supabase; if that fails, to outbox with top priority and show the hash
9. waitForTransactionReceipt via own RPC -> update receipt (success/reverted/dropped) and block number
10. Status is derived from facts, never set directly
```
If the user rejects at step 7, nothing is persisted beyond step 2, and the event stays `local` (transient `rejected` message). If step 8 fails twice, the UI shows a prominent notice with the hash and copy button. Recovery (R-8.9 AC8) scans `EventAnchored` logs for the connected address and the event hash.

### 10.5 Canonical serialization and hashing
RFC 8785 JCS subset (integers only, NFC strings), envelope per R-8.2. `scenario_report.data`: scenario disrupted keys, sorted affected keys, sorted affected relationship keys, flow types, counts, `dataset hash`. `entity_state_change.data`: entity key, previous state, new state, optional note (at most 280 chars). `dataset_snapshot.data`: dataset hash and counts. The envelope contains no Supabase ids. `core/events` receives `keccak256` by injection; `adapters/chain` supplies viem's.

### 10.6 Verification (`verifyEvent`)
Inputs: canonical JSON, salt, expected hash, submitter, chain id, contract address. Steps: recompute and compare; check the chain and contract match configuration or a displayed override; call `getAnchor`; return `match | mismatch | not_found | error`. Only `match` can produce `verified`. For signed-in users, a `verification_checks` row is written (queued if Supabase is unreachable). The standalone page `#/verify` accepts a bundle file with no account and constructs no Supabase client call (R-10.1 AC6, R-10.3 AC5).

### 10.7 Verification bundle format
```
{ "format": "dataworld.verification-bundle", "version": 1, "eventType": "...", "canonicalJson": "<exact string>", "salt": "0x..", "eventHash": "0x..",
  "chainId": 84532, "contract": "0x..", "submitter": "0x..", "transactions": [{"txHash":"0x..","blockNumber":"..."}], "instructions": "..." }
```
No Supabase ids, emails, user ids or world ids (R-10.3 AC3). The importer validates strictly: size at most 1 MB, regex on hex fields, `canonicalJson` parsed with prototype-safe parsing.

## 11. Backup and restore

### 11.1 Format
```
{ "format": "dataworld.backup", "version": 1, "exportedAt": <int>, "appVersion": "...",
  "world": { name, description, sourceLabel, isSynthetic, flowTypes, datasetHash, schemaVersion },
  "entities": [...], "relationships": [...], "layout": {...},
  "scenarios": [...], "scenarioResults": [...], "reports": [...],
  "provenance": [ { id, eventType, entityKey, schemaVersion, canonicalJson, salt, eventHash, createdAt,
                    transactions: [{ txHash, chainId, contract, submitter, blockNumber, receipt }],
                    verifications: [{ checkedAt, blockNumber, result, ... }] } ],
  "sourceFiles": [ optional { role, originalName, sha256, contentBase64 } ],
  "checksum": "<sha256 over the canonical JSON of everything above>" }
```
Optionally gzipped through the browser's `CompressionStream`. SHA-256 is for corruption detection, not authenticity. 50 MB maximum on import; cloud backups at most 40 MB.

### 11.2 Restore
1. Parse with prototype-safe parsing, validate schema, size and checksum.
2. Validate referential integrity, quotas, and recompute `datasetHash` (R-18.3 AC4).
3. Preview with counts and issues.
4. Assign new UUIDs to the world, scenarios, results, reports and events. Keep keys, payloads, salts and hashes unchanged. Because payloads do not contain world ids (R-8.2), verification stays valid.
5. Save as local draft (signed out) or to the user's cache and outbox (signed in).
6. Mark every restored transaction `restored: true` (receipt shown as "restored, not yet checked"); previous verification checks are kept as historical records. The app then reads receipts via RPC when online.
7. Show the "nothing is restored on-chain" notice (R-18.4 AC4).

## 12. Security design

### 12.1 Supabase
| Threat | Mitigation |
|---|---|
| Publishable key is public by design | Every table has RLS plus explicit grants; `anon` has none; access-control test suite (R-19.1). |
| Secret or service-role key leak | Never in `src/`, never `VITE_`; CI secret scan for `sb_secret_` and service-role JWT shapes; test harness keys live outside the web build and target a non-production project. |
| Cross-tenant write via foreign keys | Composite FKs `(world_id, user_id)`; policies with `WITH CHECK`; tests insert into other users' worlds. |
| Privilege escalation via `SECURITY DEFINER` | At most one function; `search_path = ''`; execute revoked from `public`/`anon`; listed and reviewed. |
| Views bypassing RLS | No views; if any are added, `security_invoker = true`. |
| Storage path traversal or other-user folder access | First path segment equals `auth.uid()` in the policy; reserve-then-upload metadata check; no UPDATE policy; no public buckets. |
| Over-quota denial of service of the free project | Server-side quotas via triggers; per-bucket limits; documented shared limits. |
| Token theft via XSS | CSP; React text rendering; no `dangerouslySetInnerHTML`; no third-party scripts; a residual risk because supabase-js stores sessions in browser storage. |
| Auth abuse (email sending) | Supabase rate limits; UI cooldown; optional CAPTCHA is not included and is not requested. |
| Redirect abuse | Auth redirect URL allow-list limited to the app's origins. Review wildcard preview URLs carefully. |
| Free project paused or down | Cache-based offline use; "Cloud unavailable" state; backup exports. |
| Salt and payloads readable by project admins | Documented (Q6), private from other users and the public. |
| Data at rest on device | IndexedDB is unencrypted; documented; sign-out clears by default. |

### 12.2 CSV, backups and bundles
Limits before processing; worker parse; prototype-safe parsing; text-only rendering; NFC and bidi stripping; formula-safe exports; schema-validated backups and bundles; size caps (R-19.3).

### 12.3 Wallet and transactions
No private keys or seed phrases in the app; wallet connect on click; no arbitrary signing; fixed contract target validated with `getCode`; chain checks before simulate and before send; pre-sign dialog shows true arguments; receipt truth from own RPC; stale-account detection; EIP-6963 provider chosen by the user; documented RPC trust limitation; confirmation threshold as a named constant. The wallet identity is independent of the Supabase identity (R-9.1 AC4).

### 12.4 Contract and hashing
Minimal surface, custom errors, pinned compiler, tests for duplicates and front-running, Slither review. Immutable, so a mistake means redeploying to a new address. Each anchor transaction fact records the contract address it used, keeping older events verifiable against older contracts. Hashing: restricted canonical types, known-answer vectors, cross-implementation check, salt, domain separation, schema version.

### 12.5 Web delivery
CSP: `default-src 'self'`, `connect-src 'self' https://<project-ref>.supabase.co <rpc-host>`, `img-src 'self' data:`, `frame-ancestors 'none'`; plus `X-Content-Type-Options`, `Referrer-Policy`. Lockfile committed, exact pins, `npm audit` in CI. Environment variables with `VITE_` are public: only `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`, `VITE_BASE_RPC_URL`.

## 13. Testing strategy

| Layer | Tooling | What is tested | Requirements |
|---|---|---|---|
| Core unit and property | Vitest, fast-check | Normalize, validate, build, BFS, simulation, alternatives, compare, report, canonicalization, hash, status derivation, backup build/validate | R-2, R-3, R-6, R-7, R-8, R-18 |
| Row mappers | Vitest | Round trip core ↔ rows, hostile strings, size limits | R-3.2 AC4, R-14.1 |
| Local storage | fake-indexeddb | Stores, per-user databases, schema version guard, quota fallback, sign-out cleanup | R-1.2, R-16 |
| Sync engine | Vitest with an in-memory fake of the Supabase repositories, fake-indexeddb | Idempotent replay, chunk resume, dependency blocking, conflict classes with two simulated devices, backoff, auth expiry, permanent failure, quarantine, upload abandoned, deleted in cloud | R-17 |
| RLS and Storage | Test project (non-production), two users + anon, script using supabase-js | Every table and bucket: anon denied, cross-user denied, forged `user_id`, immutability, quota triggers, catalog checks for RLS and grants, cascade and set-null | R-14, R-15, R-19.1 |
| Auth | Component tests with mocked client; one manual live test per release | OTP success and error messages, cooldown, sign-out dialogs | R-13 |
| Component | Testing Library | Mapping UI, preview, inspector, assumptions block, status text, sync indicator, XSS payloads, offline disabled states | R-2, R-5, R-6.7, R-16.4, R-17.3 |
| E2E | Playwright | Signed-out sample flow with request recording; offline after sync (`setOffline`); sign-in with a test user against the test project; second profile sees data; bundle verification with Supabase host blocked; backup restore in a fresh profile; axe checks | R-1.1, R-13, R-16, R-18, R-10.1 AC6 |
| Contract | Hardhat 3 tests, Slither | R-11.1 ACs, gas | R-11.1 |
| Chain adapter, mocked | Vitest + mocked EIP-1193 provider and public client | Reject 4001, wrong chain, add chain, insufficient funds, revert, timeout, account change, disconnect, tx persisted when Supabase write fails, persist-before-sign ordering | R-8.9, R-9 |
| Chain, live | Opt-in scripted run (`RUN_LIVE_TESTS=1`) by the user's key or via UI | Anchor, read, duplicate revert, logs, app verify | R-11.2, R-10.1 |
| Static checks | CI | Dependency boundaries, secret scan, forbidden words, "Verified" gating, no runtime SW caching of Supabase/RPC | R-3.1, R-13.5, R-1.4, R-8.7, R-16.1 |

Test environment: the RLS suite and the sign-in E2E need a non-production Supabase project (Q5). A local Supabase stack needs Docker and may not be available in every environment. Until a test project exists, those suites are written but not run, and the task records that fact. A passing build is never accepted as evidence for any requirement.

## 14. Technical risks

| Risk | Impact | Mitigation |
|---|---|---|
| Built-in Supabase email cannot serve public users | Sign-in unusable | Custom SMTP (Q1) |
| Free plan shared limits (500 MB DB, 1 GB storage) | One user can degrade others | Server-side quotas (Q2), usage view |
| Free project pause after 7 days inactive | App cloud features fail | Cache and offline mode, "Cloud unavailable" state, documented; keep-alive is a decision for you (Q5) |
| RLS or grants misconfiguration | Data exposure | Catalog checks, two-user test suite, migrations only, review per change |
| Sync data loss through bugs | Lost user changes | Outbox never drops silently; export before destructive actions; fault-injection tests |
| Salt or payload lost before anchoring | Unverifiable anchor | Persist-before-sign; bundle export; backup |
| Restore misunderstood as restoring chain state | False trust | Status cap and explicit notices (R-18.4) |
| Event hash mismatch from canonicalization bug | False mismatch or verification | Known-answer tests, cross-check, restricted types |
| React Flow at 2,000 nodes | Sluggish UI | Benchmarks, filter prompt |
| Service worker caching bugs | Stale app or cached private data | Static assets only, tests, update prompt |
| Plugin compatibility (vite-plugin-pwa with Vite 8, Hardhat plugins) | Delays | Spikes P1.6 and P9.1, fallbacks |
| TypeScript choice | Tooling issues | 6.0.3 selected from evidence; P1.1 verifies; 5.9.3 fallback |
| Public RPC rate limits | Receipt and verification failures | Configurable RPC, clear errors |
| Testnet reset | Anchors vanish | Documented; `not_found` reported honestly |
| Faucet access | Blocks live tests | User responsibility |
| Scope growth | Delays | Simplifications table in requirements |

## 15. Phase dependencies

```
P1 Foundation ─┬─► P2 Model+Sample ─► P3 Import ─────┐
               │            └─► P4 Graph ─► P5 Explorer ─► P6 Inspector ─► P7 Scenario Lab ─► P8 Report
               │
               ├─► P15 Supabase foundation + Auth ─► P16 Cloud persistence ─► P17 Local cache + Sync ─► P18 Backup/Restore
               │        (needs user: project, SMTP)       (needs P3, P7, P8 for content types)
               │
               └─► P9 Contract ─► P10 Deployment (user-controlled) ─► [live tests]
 P11 Events/Wallet/Tx needs P2 + P9 + P16 (persistence) ; P12 Verification needs P11 ; P13 Security/Test needs most ; P14 Polish/Deploy last
```
Parallel streams after P1: (a) P2 to P8, (b) P15 then P16 and P17, (c) P9 then P10. P11 begins with its pure parts (P11.1 to P11.3) in parallel with (a), and joins (b) and (c) at P11.5 onward.
