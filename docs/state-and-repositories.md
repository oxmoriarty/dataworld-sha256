# State and repositories

Developer notes for the state layer (`src/state`), the Result and error types
(`src/core/result`), the repository interfaces (`src/services/repositories`), the in-memory
adapter (`src/adapters/memory`) and the shared contract suite (`src/testing/repository-contract`).

## State approach

Decision for design 3.1: external stores read with React's `useSyncExternalStore`. No state
library is used (no Redux, Zustand or MobX). The stores are small, hold immutable state and
need no middleware, so a library would add a dependency without removing code.

- `createStore(initial)` in `src/state/store.ts` returns `getState`, `subscribe`, `setState`,
  `isDestroyed` and `destroy`. The members are arrow-function properties, so they can be passed
  around unbound (for example `manager.subscribe` into `useSyncExternalStore`).
- State objects are replaced, never mutated. `setState` ignores a value that is `Object.is` equal
  to the current one and notifies listeners only on a real change.
- A listener that throws does not stop later listeners. `setState` commits the state, runs every
  listener, then rethrows the first error to the writer. Listeners should still avoid throwing.
- `destroy()` clears listeners and turns every later `setState` into a no-op. A late async write
  to a destroyed store is dropped, and `subscribe` on a destroyed store returns a no-op
  unsubscribe.
- `useStoreSelector(store, selector, isEqual = Object.is)` subscribes a component to a slice.
  Selectors must be pure and cheap. The snapshot stays referentially stable while the state is
  unchanged or the new selection is equal.
- Each store file exports a `createXStore()` factory and an `xActions` object of functions that
  take the store as first argument.

## Stores

| Store      | State                                                                                                                                                                                                                                                                 | Lifetime  |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Session    | `SessionState`: initializing, unauthenticated, authenticated, authenticated-offline, expired (with `userId`), recovery. Holds no tokens or emails.                                                                                                                    | App       |
| World      | `worlds: WorldListItem[]` (`{ summary: WorldSummary, location }`), `activeWorldId`, `status` (`idle`, `loading`, `ready`, `error`). `location` is `cloud-synced`, `cloud-pending`, `local-draft`, `sample` or `session` (in memory for this session only, not saved). | Protected |
| Scenario   | `scenarios`, `activeScenarioId`.                                                                                                                                                                                                                                      | Protected |
| View       | `selectedEntityKey`, `searchQuery`.                                                                                                                                                                                                                                   | Protected |
| Provenance | `events` (`setEvents`, `addEvent`).                                                                                                                                                                                                                                   | Protected |
| Wallet     | `disconnected`, or `connected` with `address` and `chainId`.                                                                                                                                                                                                          | Protected |
| Sync       | `status` (`idle`, `syncing`, `offline`, `cloud_unavailable`), `pendingOperations`.                                                                                                                                                                                    | Protected |

`sessionUserId(state)` returns the user id for `authenticated` and `authenticated-offline`, and
`null` for every other status (including `expired`). `createSessionStore` starts at
`unauthenticated` by default.

## Protected store lifecycle

`createProtectedStores(userId)` builds the six protected stores as one `ProtectedStores` bundle
with a `userId` and a `destroy()` that destroys every member.

`createProtectedStoresManager(session, factory = createProtectedStores)` follows the session
store:

1. `start()` subscribes to the session store and runs one sync. A second `start()` is ignored.
2. On each session change the manager compares the bundle's `userId` with `sessionUserId`.
   Equal values do nothing, so moving between `authenticated` and `authenticated-offline` for the
   same user keeps the bundle.
3. When the user differs, the manager creates the new bundle (or none when the session has no
   user), then destroys the old bundle, then notifies its own subscribers. Switching user A to
   user B therefore never exposes A's stores to B, and late writes for A are dropped.
4. `stop()` unsubscribes from the session, destroys the current bundle and notifies once.
5. `getSnapshot()` returns the current bundle or `null`.

The manager can be restarted. `ProtectedStoresProvider` calls `start()` in an effect and `stop()`
in its cleanup, so React StrictMode's mount, unmount, mount sequence ends with a fresh working
bundle.

Components read the bundle through `ProtectedStoresGate`, which renders its `fallback` until a
bundle exists, and `useProtectedStores()`, which throws when used outside a gate. `App.tsx`
mounts `SessionStoreProvider` and `ProtectedStoresProvider` around the router.

Not wired yet: P15 connects the manager to the real session store (auth service) and places the
Gate on the protected routes. Until then the session stays `unauthenticated` and no protected
store exists.

## Result and errors

`Result<T, E = AppError>` is `{ ok: true, value }` or `{ ok: false, error }`. Helpers: `ok`,
`err`, `map`, `mapErr`, `andThen`, `unwrapOr`, `assertNever` (for exhaustive switches),
`tryCatch` and `tryCatchAsync`.

`tryCatch` and `tryCatchAsync` take a `classify` function. A throw becomes an error only when
`classify` returns an `AppError`. An unclassified throw is rethrown, so programming errors stay
loud. Nothing converts an unknown throw into `internal`.

Every `AppError` has a `kind` and a fixed `message`. Messages never echo user values,
credentials, SQL, URLs or stack data. There are no backend-specific codes.

| `kind`              | Meaning                                                                              | Use when                                                                            | Never carries                  |
| ------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------ |
| `not_found`         | `resource` (and optional `id`) does not exist                                        | A lookup by id finds nothing, or a referenced parent is missing                     | Row data, owner info           |
| `validation`        | `issues`: list of `{ field, issue }`                                                 | Input fails model validation                                                        | The rejected values            |
| `conflict`          | `resource` and `reason`: `already_exists`, `revision_mismatch`, `invalid_transition` | A uniqueness, revision or state rule blocks the write                               | The conflicting record         |
| `unavailable`       | The backing service cannot be reached                                                | An adapter cannot reach its store or network                                        | URLs, status codes, raw errors |
| `permission_denied` | The caller may not do this                                                           | An adapter is told the action is not allowed                                        | Policy or role details         |
| `integrity`         | `resource` (and optional `id`): stored data failed a check                           | An id exists with different content on a repeated insert, or stored data is corrupt | The differing content          |
| `internal`          | Unexpected adapter failure                                                           | An adapter explicitly reports it. Never built from a stray throw                    | Stack traces, causes           |

`ResourceKind` is `world`, `scenario`, `provenance_event`, `anchor_transaction` or
`verification_check`. Constructors: `notFound`, `validation`, `conflict`, `unavailable`,
`permissionDenied`, `integrity`, `internal`.

## Repository interfaces

The interfaces live in `src/services/repositories`, together with
`RepositorySet { worlds, scenarios, results, reports, layouts, provenance }`. Every method returns `Promise<Result<...>>`.

Shared assumptions:

- An instance is bound to one owner by the factory that creates it. No method takes a user id.
- The server assigns `revision` (1 on create, plus one per update) and `createdAt`. Callers never
  send them.
- Updates take `expectedRevision`. A stale value gives `conflict` with `revision_mismatch`.
- Provenance is insert-only. No method edits an event.
- Re-inserting identical content under an existing id succeeds and returns the stored value
  (design 5.4). Different content under that id gives `integrity`.
- Stored results and reports are immutable and carry a `format: 1` JSON body of at most 1 MiB
  (design 16.7). The JSON is written and read by the core codec `src/core/records`.

### WorldRepository

| Method                                             | Returns                            | Errors                                                      |
| -------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------- |
| `createWorld(world: NewWorld)`                     | `World`                            | `validation`; `conflict` (`already_exists`)                 |
| `getWorld(id)`                                     | `World`                            | `not_found`                                                 |
| `listWorlds()`                                     | `WorldSummary[]` in creation order | none expected beyond adapter-level `unavailable`            |
| `updateWorldMetadata(id, patch, expectedRevision)` | `WorldSummary`                     | `validation`; `not_found`; `conflict` (`revision_mismatch`) |
| `deleteWorld(id)`                                  | `void`                             | `not_found`                                                 |

Deleting a world deletes its scenarios, results, reports and layout. Its provenance events are kept with `worldId` set to
`null`.

### ScenarioRepository

| Method                                        | Returns                        | Errors                                                                                                                                   |
| --------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `createScenario(scenario: NewScenario)`       | `Scenario` (revision 1)        | `validation` (including a change that targets an entity key absent from the world); `not_found` (`world`); `conflict` (`already_exists`) |
| `getScenario(id)`                             | `Scenario`                     | `not_found`                                                                                                                              |
| `listScenarios(worldId)`                      | `Scenario[]` in creation order | `not_found` (`world`)                                                                                                                    |
| `updateScenario(id, patch, expectedRevision)` | `Scenario`                     | `validation` (including unknown entity keys); `not_found`; `conflict` (`revision_mismatch`)                                              |
| `deleteScenario(id)`                          | `void`                         | `not_found`                                                                                                                              |

### ScenarioResultRepository and ReportRepository

| Method                    | Returns                                                                               | Errors                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `saveResult(record)`      | `StoredScenarioResult`                                                                | `validation` (shape, `format`, size); `not_found` (`scenario`, also for a scenario of another world); `integrity` (same id, different content) |
| `getResult(id)`           | `StoredScenarioResult`                                                                | `not_found` (`scenario_result`)                                                                                                                |
| `listResults(scenarioId)` | `{ results, failed }`: `StoredScenarioResult[]` oldest first, and the skipped records | `not_found` (`scenario`)                                                                                                                       |
| `saveReport(record)`      | `StoredReport`                                                                        | `validation`; `not_found` (`scenario_result`, also for a result of another world); `integrity` (same id, different content)                    |
| `getReport(id)`           | `StoredReport`                                                                        | `not_found` (`impact_report`)                                                                                                                  |
| `listReports(worldId)`    | `{ reports, failed }`: `StoredReport[]` oldest first, and the skipped records         | `not_found` (`world`)                                                                                                                          |

Identical content saved again returns the stored record. Results and reports go with their
scenario or world. The size is measured as PostgreSQL prints `jsonb::text`, so a body the
repository accepts passes the column check.

### Skipped records in list loads

Every list that reads stored records (`listEvents`, `listResults`, `listReports`) skips a record it
cannot return and reports it in `failed` instead of failing the whole call (design 16.6, 16.11).
Each entry is `{ id, reason }`:

- `hash_mismatch`: a provenance event whose `canonicalJson` does not hash to `eventHash`.
- `invalid_record`: a row or record that fails validation or decoding (provenance rows the cloud
  mappers reject; a stored result or report that fails `validateStoredScenarioResult` or
  `validateStoredReport`, for example a body without `format: 1`).

A skipped record is never shown as valid. The UI shows only a count ("1 saved report could not be
read.", "N saved reports could not be read.", the same for saved results, "1 record could not be
read." for provenance; a hash failure keeps "1 record failed its integrity check."), never the
record. The list still succeeds when every record is skipped. Failures of the call itself (network,
permission) stay errors.

`id` is `null` when the row has no readable id, so the caller can still count it but cannot name
it. For cloud rows the id is readable only when it is a UUID; a missing, non-string or non-UUID id
is `null`, and its value is never echoed. Local (IndexedDB) records are keyed by `id`, so a damaged
local record keeps its id; a local record without a string `scenarioId`, `worldId` or `id` cannot
be placed in a list and is not counted. The in-memory adapter validates on save and freezes
records, so it never holds an unreadable one and always returns `failed: []`.

Single reads (`getEvent`, `getResult`, `getReport`) still return an `integrity` or `validation`
error for a bad record. `reopenScenario` also returns `unreadable`, the number of stored results
of the scenario that were skipped; the Scenario Lab shows it next to "Opened ...".

### LayoutRepository

`getLayout`, `applyLayout(worldId, moves, expectedRevision)`, `resetLayout(worldId,
expectedRevision)` and `restorePreviousLayout(worldId, expectedRevision)`. Every write is a
compare-and-set on `revision`; `applyLayout` puts the moves on top of the stored positions
(`core/layout` `mergeMoves`). The caller retries a stale write with `writeWithRebase` (3 attempts,
`src/services/layout/saveLayout.ts`). `restorePreviousLayout` saves the previous positions as a new
revision; `conflict` (`invalid_transition`) means there is no previous layout.

### ProvenanceRepository

| Method                                                           | Returns                                                                                                   | Errors                                                                                                                                                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appendEvent(event: NewProvenanceEvent)`                         | `ProvenanceEvent` with empty transactions and verifications                                               | `validation`; `not_found` (`world`) for a missing non-null `worldId`; `integrity` for an existing id with different content; `conflict` (`already_exists`) when another id holds the same `eventHash` |
| `getEvent(id)`                                                   | `ProvenanceEvent`                                                                                         | `not_found`                                                                                                                                                                                           |
| `listEvents(filter?)`                                            | `{ events, failed }`: events in append order that pass the hash check and decode, and the skipped records | none. `filter.worldId` selects a world, `null` selects events whose world was deleted                                                                                                                 |
| `deleteEvent(id)`                                                | `void`                                                                                                    | `not_found`. Removes the event with its transactions and verifications                                                                                                                                |
| `addTransaction(eventId, transaction: AnchorTx)`                 | `AnchorTx`                                                                                                | `validation`; `not_found` (`provenance_event`); `integrity`; `conflict` (`already_exists`) when the `txHash` is already recorded for the chain under another id                                       |
| `updateTransactionReceipt(transactionId, update: ReceiptUpdate)` | `AnchorTx`                                                                                                | `validation`; `not_found` (`anchor_transaction`); `conflict` (`invalid_transition`)                                                                                                                   |
| `addVerification(eventId, check: VerificationCheck)`             | `VerificationCheck`                                                                                       | `validation`; `not_found` (`provenance_event`); `integrity`                                                                                                                                           |

`updateTransactionReceipt` moves a transaction from `pending` to a terminal receipt. Repeating
the same terminal value with the same block number succeeds. No other field can change. The
repository never stores or derives an event's status.

## In-memory adapter

`createInMemoryRepositories(options?)` in `src/adapters/memory/memoryRepositories.ts` returns a
`RepositorySet`. `options.now` is a clock for `createdAt` and defaults to `Date.now`.

- Each call creates isolated state. There is no module-level mutable state.
- Stored and returned values are deep-frozen copies. Callers cannot mutate stored data, and later
  changes to an input do not affect it. Null-prototype attribute maps are preserved.
- It is temporary and non-persistent. Data lives in the returned object and is lost when that
  object is dropped. It is not cloud or local persistence, and nothing in it is an anchored
  transaction.
- Use it for tests, previews and as the reference implementation for the contract suite.

## Contract suite for new adapters

`src/testing/repository-contract` exports `runRepositoryContracts(name, factory)`. It registers
vitest tests that use only the public interfaces and `Result` values. The per-repository runners
`runWorldRepositoryContract`, `runScenarioRepositoryContract` and
`runProvenanceRepositoryContract` take the same arguments, and `fixtures.ts` exports the builders
the tests use (`makeWorld`, `makeScenario`, `makeEvent`, `makeTransaction`, `makeVerification`,
`hash`).

`factory` has type `() => RepositorySet | Promise<RepositorySet>`. It must return a fresh,
isolated set on every call, because the suite calls it once per test. For a persistent adapter
this means a new database, schema, user or namespace each time.

To add an adapter (P16 cloud, P17 local), create a test file next to it:

```ts
import { runRepositoryContracts } from '../../testing/repository-contract';

runRepositoryContracts('local', () => createLocalRepositories(freshDatabase()));
```

The adapter passes when every contract test passes without edits to the suite. Behaviour that
only one adapter has (clock injection, freezing) goes in adapter-specific tests, as in
`memoryRepositories.contract.test.ts`. Code under `src/testing/` must never be reachable from
the production entry point (checked by `npm run check:boundaries`).

## IndexedDB access (P15.4)

No repository uses IndexedDB yet. The only allowed entry point is
`src/adapters/storage/guardedIndexedDb.ts`. Its `open` and `databases` reject with
`IndexedDbAccessError` unless the session store is `authenticated` or `authenticated-offline`,
and they do not touch the browser's `indexedDB` before that check. The `indexeddb-direct-use`
boundary rule rejects `indexedDB` and `idb` anywhere else under `src/`. Future IndexedDB
repositories (P17) must obtain their database through this module. Sealing and purging databases
on logout are P17.2.

## Login, logout and session experiences (P15.6)

- `/login` signs in with email and password through `AuthService.login()`. Every credential
  failure shows one message. An unverified account is sent to `/verify-email`.
  `/login?reason=expired` shows the expired-session notice above the form.
- `LogoutControls` (`src/app/auth/LogoutControls.tsx`, reused by the Account page) offers
  `Sign out` (explicit scope `local`) and `Sign out of all devices` (explicit `global`, after a
  confirmation). Logout goes through `AppSession.logout`, which calls the session controller and
  then announces the sign-out to other tabs.
- `SessionBanner` explains `authenticated-offline`: "You are offline" or "Cloud unavailable"
  (`cloudUnavailable`). The user stays signed in. With device sync (stage 3) the text says that
  changes are saved on this device and will sync, that worlds already on the device stay available,
  that a world that is not on the device cannot be opened, and when the last sync was. Without
  device sync it still says that saving needs a connection (design 16.12).
- `src/app/auth/crossTab.ts` broadcasts `{ type: 'signed_out' }` on a `BroadcastChannel`
  (`dw-auth`). It carries no user id, email, token or password. A receiving tab calls
  `controller.signedOutElsewhere()`, which never announces again. Without `BroadcastChannel` it
  does nothing. Clearing local data on logout is not part of P15.6.
