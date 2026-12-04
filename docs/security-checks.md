# Code quality and security checks

These checks need no network, no database and no credentials. All of them run in `npm test`
(the `scripts/**/*.test.ts` suites). The commands below run one check on its own.

| Command                      | What it does                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run lint`               | ESLint over the whole repository.                                                                   |
| `npm run format:check`       | Prettier check (no changes). `npm run format` rewrites files.                                       |
| `npm run check:boundaries`   | Dependency-boundary rules on the real import graph.                                                 |
| `npm run check:secrets`      | Secret scan of tracked and not-ignored files.                                                       |
| `npm run check:supabase-env` | Build guard: rejects secrets in `VITE_` variables and `.env*` files. Runs first in `npm run build`. |
| `npm run check:migrations`   | SQL migration lint for `supabase/migrations/`.                                                      |
| `npm run check:chunks`       | After `npm run build`: the public entry closure imports no protected chunk (see below).             |
| `npm run check:security`     | The three `check:*` commands above in sequence.                                                     |

Each `check:*` command exits with status 1 on a violation and prints `file:line [rule] message`.

## Linting and formatting

- **ESLint 10** with `@eslint/js` recommended, `typescript-eslint` `strictTypeChecked` and
  `stylisticTypeChecked` (type-aware, through the TypeScript project service), and
  `eslint-plugin-react-hooks`. Config: `eslint.config.js`.
- **Prettier 3** formats code, JSON, CSS, HTML and Markdown. Config: `.prettierrc.json`
  (single quotes, trailing commas, 100 columns, LF). Ignored paths: `.prettierignore`.
- ESLint has no formatting rules enabled, so the two tools do not overlap and no
  `eslint-config-prettier` is needed.
- `eslint-plugin-react` is not used: its current release does not declare support for ESLint 10.
  `typescript-eslint` strict rules, `react-hooks`, and the `strict` TypeScript compiler options
  cover the React rules this project needs. Revisit when the plugin supports ESLint 10.
- Browser globals apply to `src/`, Node globals to `scripts/` and tool configs.

## Dependency boundaries

Implemented in `scripts/lib/depgraph.ts` (module graph) and `scripts/lib/boundaries.ts` (rules).
The graph is built with the TypeScript compiler API and the project's `tsconfig.json`, so it
follows relative imports, `paths` aliases, `import type`, `export ... from`, `export *`, dynamic
`import()` and `require()`, and walks transitively. Rules:

| Rule id                        | Boundary                                                                                                                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `core-forbidden-import`        | `src/core/**`, and everything it reaches, must not import `react`, `react-dom`, `@xyflow/react`, `viem`, `@supabase/*`, `idb` or `papaparse`. A `.tsx` file in core is also rejected (JSX needs React).                  |
| `core-dom-global`              | Same scope: no DOM globals such as `window`, `document`, `localStorage`, `HTMLElement`, also through `globalThis.x`.                                                                                                     |
| `core-network-global`          | Same scope: no `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and similar, and no Node network built-ins (`node:http`, `node:https`, `node:net` ...).                                                             |
| `public-imports-protected`     | `src/app/public/**` must not import `src/app/protected/**`, directly (any import kind) or through static imports of shared modules. A shared module that only lazy-loads protected views (the route table) is allowed.   |
| `verifier-imports-cloud`       | The standalone verifier (`src/app/protected/Verify.tsx`, `src/app/protected/verify/`, `src/services/verifier/`, `src/core/verifier/`) must not reach `src/adapters/cloud/**` or `@supabase/*`, directly or transitively. |
| `wallet-auth-independence`     | Wallet modules (`src/adapters/chain/wallet*`, `eip1193.ts`, `src/state/wallet.ts`) and auth modules (`src/services/auth/`, `src/app/auth/`, `src/adapters/cloud/auth/`) must not import each other directly (R-9.5 AC4). |
| `testing-reachable-from-entry` | Nothing in `src/testing/**`, and no `*.test.*` or `*.spec.*` file, may be reachable from the production entry points (the `<script src>` modules in `index.html`), through static or dynamic imports.                    |
| `indexeddb-direct-use`         | `indexedDB` (also `window.`/`globalThis.`) and the `idb` package may appear only in `src/adapters/storage/guardedIndexedDb.ts`, which refuses to open or list databases without a session (P15.4).                       |
| `unresolved-import`            | An import that cannot be resolved, or a computed `import(x)`, fails the check instead of being skipped.                                                                                                                  |

Global-use detection uses the type checker: only identifiers that resolve to the TypeScript
default libraries, `@types/node`, or nothing at all are flagged. A local variable, parameter,
property or import named `fetch` or `window` is not.

To change a boundary, edit `DEFAULT_CONFIG` in `scripts/lib/boundaries.ts` and add a test case to
`scripts/lib/boundaries.test.ts`. If the verifier moves, update `verifierPaths`.

## Secret scan

`scripts/lib/secrets.ts` holds the rules as data (`SECRET_RULES`). The scan covers every file Git
tracks or would add (`git ls-files --cached --others --exclude-standard`), skipping binaries,
files over 1 MB, `node_modules`, `dist`, `.agents/` and `package-lock.json`. The scanner's own
`secrets.ts` and `secrets.test.ts` are skipped because they necessarily contain key names; their
test values are assembled at run time and are synthetic.

Detected: `sb_secret_` keys; JWT-shaped credentials whose decoded role is not `anon` (a
service-role token, or a token that cannot be decoded); private-key blocks (PEM, RSA, EC,
OpenSSH); 64-hex wallet private-key assignments; mnemonic or seed-phrase assignments of 12, 15,
18, 21 or 24 words; SMTP credentials (`smtp_pass`, `SMTP_PASSWORD`, `app_password`,
`GOOGLE_APP_PASSWORD` assignments with a literal value); `VITE_` variables whose name contains
SECRET, SERVICE_ROLE, PRIVATE, PASS/PASSWORD, MNEMONIC, SEED, JWT, TOKEN, SMTP, API_KEY and
similar; and any tracked `.env*` file other than `.env.example`.

Not flagged: placeholders (`<app-password>`, `${VAR}`, `xxxx`, `your-...`, empty values), type
declarations and code references such as a function call, `sb_publishable_` keys, the legacy `anon` JWT, and the allowed
public variables `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`,
`VITE_BASE_RPC_URL` (`VITE_ALLOWED_NAMES`).

Output shows only file, line, rule id and a fixed description. The matched value is never
printed, so a CI log cannot leak it. If a finding is real, remove it and rotate the credential.
The build-output scan (`scripts/scan-dist`) belongs to task P1.7.

`.gitignore` ignores `.env*` and re-includes `.env.example` (placeholders only).

## Migration lint

`scripts/lib/migrations.ts` tokenises SQL (comments removed, strings masked, quoted identifiers
unquoted, statements split outside dollar-quoted bodies) and checks the normalised statements in
`supabase/migrations/`. A missing directory passes. Rules:

| Rule id                   | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `file-name`, `file-order` | Names are `NNNN_snake_case.sql`: four digits, starting at `0001`, no gaps, no duplicates. Other files in the directory are rejected (`.gitkeep` is allowed).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `rls-missing`             | Every `CREATE TABLE` (not temporary) needs `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` in the same file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `rls-disabled`            | `DISABLE ROW LEVEL SECURITY` is rejected.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `anon-grant`              | `GRANT ... TO anon` or `TO PUBLIC` (including `ALTER DEFAULT PRIVILEGES`) and policies `TO anon` or `TO public`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `security-definer`        | Any `SECURITY DEFINER`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `quota-trigger`           | A trigger or its function (in any migration) that counts rows (`count`, `sum`, `array_agg`, `cardinality`, `array_length`, `row_number` and similar), an RLS policy that does, or identifiers containing `quota`, `per_user_limit` or `max_*_per_user`. One exception: `public.world_import_guard` may use `count(*)` filtered on `world_id` (R-14.4 AC2), and only if it never mentions `user_id` or `auth.uid()`.                                                                                                                                                                                                                                         |
| `destructive-statement`   | `DROP TABLE`, `DROP SCHEMA`, `DROP DATABASE`, `DROP OWNED`, `TRUNCATE`, `DELETE FROM`, top-level `UPDATE`, a `WITH` statement containing `DELETE FROM` or `UPDATE ... SET`, `MERGE ... WHEN MATCHED THEN DELETE/UPDATE`, any `DROP TYPE/EXTENSION/DOMAIN/VIEW/SEQUENCE/FUNCTION/TRIGGER/POLICY/INDEX ... CASCADE`, `ALTER TABLE ... DROP [COLUMN]` and `ALTER COLUMN ... TYPE` fail unless the file carries the export header (below). `DROP POLICY/TRIGGER/FUNCTION/INDEX`, `DROP CONSTRAINT`, `DROP DEFAULT`, `DROP NOT NULL` and `CREATE OR REPLACE` stay allowed. Statements inside function bodies and policies are not top-level and are not matched. |
| `destructive-header`      | A comment line containing `destructive-ok` in the leading comment block must be exactly `-- destructive-ok: export recorded in docs/migrations.md entry <id>`, where `<id>` is the file name without `.sql`. Any other wording, a foreign id, or a header after the first statement does not count.                                                                                                                                                                                                                                                                                                                                                         |
| `doc-placeholder`         | `docs/migrations.md` (checked by `npm run check:migrations` with the default directory) must hold placeholders only: no 20 character project URL or reference, API key, JWT, access token or database URL with a password.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `cannot-verify`           | The lint cannot decide: unterminated quote or comment, `DO` blocks, `EXECUTE` in function bodies, `CREATE SCHEMA` with embedded tables, a trigger whose function is not defined in the migrations (except `moddatetime` and similar extension helpers).                                                                                                                                                                                                                                                                                                                                                                                                     |

The header is a claim: the lint cannot see the export. It does not read the application log, so the
owner confirms the log entry before applying. The checklist items that stay manual are granted
privileges that are broader than needed, indirect counting, idempotency, and "never edit an applied
migration" (git history and the log are the only evidence). See `docs/migrations.md`.

## Known limits of static analysis

- Boundaries: a specifier built at run time cannot be followed. It is reported as
  `unresolved-import`, not ignored. `core` global checks see identifiers in source, so access
  through an alias (`const g = globalThis; g['fet' + 'ch']`) is not detected. Type-only
  references to DOM types are flagged on purpose. The checks pass vacuously for directories that
  do not exist yet (`src/core`, `src/adapters/cloud`); the unit tests prove the rules on fixtures.
- Secrets: pattern based. Encoded or split secrets, unknown token formats and mnemonic phrases
  without a naming key (`mnemonic`, `seed_phrase` ...) are not found. Prose that mentions a
  key name next to a literal value can raise a false positive; use a placeholder instead. High
  entropy generic strings are not flagged, to keep false positives low.
- Migrations: this is a lint, not a SQL parser. It does not execute SQL, resolve `search_path`,
  or know about tables that exist from earlier applied migrations. Counting is detected by a list of
  aggregate and window calls plus quota-style names, so a quota built another way (for example a
  hand-written loop or a function the trigger calls indirectly) needs the owner's review against `docs/migrations.md` (R-14.6 AC3).
  Policies without a `TO` clause are not flagged.

## P1.7 Production output scan (`npm run scan:dist`)

`npm run build && npm run scan:dist [-- <dist-dir>]` scans the built output (default `./dist`)
with `scripts/lib/scan-dist.ts`. It exits 1 on any finding, a missing or non-directory path, or
an empty directory. Output lists file, rule id and a fixed description, never a value.

| Rule id                                                   | Meaning                                                                                                                                              |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1.3 rules (`supabase-secret-key`, `smtp-credential` ...) | All `SECRET_RULES` from `secrets.ts` run on every file, including private-key blocks and SMTP credentials. Lines over 20000 characters are windowed. |
| `vite-name`                                               | Any `VITE_` name other than `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_REGISTRY_ADDRESS`, `VITE_BASE_RPC_URL`.                      |
| `testing-path`, `testing-code`                            | A `src/testing` path, or a `src/testing/` string in a file.                                                                                          |
| `prohibited-path`                                         | A `supabase`, `docs` or `migrations` directory, `supabase-*` files, or `.sql` files.                                                                 |
| `env-file`                                                | Any `.env*` file, including `.env.example`.                                                                                                          |
| `source-map`, `source-map-comment`                        | A `.map` file or a `sourceMappingURL` comment. `vite.config.ts` sets `build.sourcemap` to `false`.                                                   |
| `symlink`, `dist-missing`, `dist-empty`                   | Symbolic links (not followed), or no output to scan.                                                                                                 |

Limits: pattern based like the repository scan. Every file is read as latin1 text with no size
cap. Windows of a long line are split at `;` or `,`, so a secret containing those characters
across a split is only caught through the 300 character overlap. Encoded or obfuscated secrets
are not found. A `VITE_` name that appears in a dependency's own text is also reported, by design.

## Supabase configuration guard (P15.2)

`npm run build` first runs `check:supabase-env` (`scripts/check-supabase-env.ts`,
`scripts/lib/supabase-env.ts`). It applies the P1.3 rules to every `VITE_` process variable and
to `.env*` files in the project root, and rejects any `VITE_` name outside the approved list.
It fails on `sb_secret_` keys and non-anon JWTs, and passes when the variables are absent. The
output never contains values.

`src/adapters/cloud/supabaseConfig.ts` validates `VITE_SUPABASE_URL` (HTTPS in production, http
only for localhost in development, no credentials, path or query) and
`VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_` or an anon JWT). Errors are `validation`
errors with fixed field and issue codes. `supabaseClient.ts` is the only SDK import and builds
the client lazily, so the build and offline shell need no configuration.

## Route gate checks (P15.4)

- **Chunk separation** (`npm run check:chunks`, `scripts/lib/chunk-check.ts`). The production
  build records its chunk graph in `node_modules/.cache/dataworld/chunk-graph.json`. The check
  fails if the static import closure of an entry chunk holds a module from `src/app/protected/`
  or `src/testing/`, if any non-protected chunk imports a protected chunk statically, if
  `src/app/AuthGate.tsx` is not in the entry closure, or if a protected chunk is not reached by
  a dynamic `import()`. An empty graph also fails. It needs a fresh `npm run build`, so it is not
  part of `check:security`. The e2e global setup runs it after the production build, which puts
  it in CI through the Playwright step.
- **No e2e hook in production.** `scan:dist` rejects `__DW_E2E_` and `FakeAuthService` in `dist/`
  (rule `e2e-hook`). The route guard Playwright spec also checks that the production page has no
  `window.__DW_E2E_AUTH__`.
- **IndexedDB** is covered by the `indexeddb-direct-use` boundary rule above and by the guarded
  opener tests.

## Known advisories

`npm audit --omit=dev` reports one high-severity advisory, listed as two entries (`ws` and `viem` through it). It is deliberately not suppressed.

- **GHSA-37g9-w4hg-h9qr, `ws` < 8.23.0** (CVSS 7.5, CWE-400/770): memory exhaustion by unbounded
  automatic pong replies to ping frames. Installed: `ws` 8.21.0 via `viem` 2.58.8 (`dependencies.ws`
  is pinned exactly, plus `isows` 1.0.7 which has `ws` as a peer).
- **Why it does not affect the app today.** `ws` is a Node WebSocket implementation used by viem's
  `webSocket` transport. The app has no WebSocket server, uses only viem's `keccak256`, and `ws`
  is not in `dist/` (checked by grep, see the P11.2 report). viem entered the browser build with
  P12.3; see the reassessment below.
- **Investigation (npm registry, P11.2).** Patched `ws` is 8.23.0 (8.23.1 is latest 8.x, Node >=10).
  viem `latest` is 2.58.8, the version we pin, so no 2.x release depends on a patched `ws`. The only
  viem without a `ws` dependency is `3.0.0-next.16` (pre-release, major, TypeScript `>=5.9.0`), which
  conflicts with the design pin 2.58.8 (design 1.2) and with `@nomicfoundation/hardhat-toolbox-viem`
  (peer `viem ^2.47.6`). `npm audit` offers only a downgrade to viem 0.2.1, which is unusable. An
  npm `overrides` entry forcing `ws` 8.23.x is technically possible but replaces a dependency of a
  package we have not tested that way, so it was not applied.
- **Reassessed when viem entered the browser build (P12.3).** The bundle does not contain `ws`.
  Evidence: after `npm run build` and `npm run build:e2e`, no file in `dist/` or `dist-e2e/`
  contains `isows`, `Sec-WebSocket`, `permessage-deflate` or `WebSocketServer`, and the viem chunk
  (`chain-lib-*.js`, with the `Verify` route chunk) has no `WebSocket` reference at all. The only
  `WebSocket` strings in the output belong to `@supabase/realtime-js` in the entry chunk, which
  is unrelated to this advisory. Reasons: app code uses viem's `http` transport only
  (`src/adapters/chain/publicClient.ts`), and `src/adapters/chain/httpOnly.test.ts` fails if app
  code references `webSocket`, `ipc`, `ws`, `isows` or `WebSocket`; viem's `webSocket` transport
  is not imported, so tree shaking drops it; and `isows` resolves to the browser's native
  `WebSocket` (`"browser": "./_esm/native.js"`), never to `ws`. The advisory therefore stays a
  Node-side dependency finding (`npm audit` still lists it). Re-check this after any viem upgrade
  and whenever a new transport or `viem/utils/rpc` import is added.
- **Chunking.** viem and its dependencies (`ox`, `abitype`, `@noble/*`, `@scure/*`) are emitted
  as the `chain-lib` chunk (`CHAIN_LIBRARY_CHUNK` in `vite.config.ts`, 287 kB, 88 kB gzip). It is
  not in the entry's static closure. It is in the service worker precache, because the precached
  cloud backend builder loads the `keccak` chunk that imports it (design 16, item 14: accepted,
  code only, no user data). Without the chunk group, viem's own lazy chunks (`ccip`, `secp256k1`)
  imported the protected `Verify` chunk statically and `check:chunks` failed.
  `scripts/boundaries.repo.test.ts` asserts the entry's static closure never imports `viem`.
