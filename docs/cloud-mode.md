# Cloud mode

Status: built against the in-repo fakes. The Supabase project does not exist yet and the
migrations are not applied (P16.5, owner task), so nothing here has run against a live project. The
live checks are in [pending-live-checks.md](pending-live-checks.md).

## Cloud mode is always on

Owner decision, design 16 item 1: a signed-in user's worlds are saved to Supabase. There is no build
switch, no run-time toggle and no per-user choice (the interim `VITE_CLOUD_WORLDS` variable was
removed). Sync stage 3 (design 5.12) is active: every world is kept on the device and synced to
Supabase.

- **Writes go to the device first.** An import, a rename, a scenario, a layout move, a saved result
  or report and a provenance record are written to the user's IndexedDB database
  (`src/adapters/local`). In the same transaction an operation is added to the outbox (design 5.2).
  Saving works offline.
- **The runner sends the outbox.** `src/state/syncController.ts` runs the single-tab runner
  (`src/services/sync/runner.ts`) at login, when the browser comes back online, about half a second
  after a local change, and on "Sync now" in the header. Each operation is idempotent and goes through
  the cloud repositories and the upload steps in `src/adapters/cloud` (`cloudWorldUploads.ts`,
  `cloudFileOps.ts`). An operation whose `userId` is not the session user is quarantined, never run.
  A failed call is classified (`src/services/sync/failure.ts`, `classifyCloudError`; design 5.5):
  - Offline, an outage and a paused project (`cloud_unavailable`) and temporary errors (429, other
    5xx) leave the operation queued and wait with a backoff of 1 s, 2 s, 4 s and so on up to 5
    minutes, with jitter. "Sync now" or the browser coming back online ends the wait. These never
    end the session and never touch the data on the device. An unrecognised error is retried three
    times, then the operation is `failed`.
  - A refused session (401, expired token) pauses the outbox. The operations stay queued and the
    same user's next sign-in resumes them.
  - A full or restricted project blocks the operation (`blocked`, reason `capacity`). It is tried
    again every 15 minutes while the app is open, on request, and as soon as another write goes
    through. A world blocked this way is never removed for staleness.
  - A request that the platform keeps refusing as too large is split in halves down to 25 rows; if
    even that is refused the operation is `failed` (`request_too_large`).
  - Everything else (refused by policy, constraint violation, invalid data) is `failed` with a
    fixed reason. A handler that throws is a failed try, not a stuck operation.
  - A `failed`, `blocked` or `quarantined` operation holds back only the operations that depend on
    it (the same record, or a record it needs created first; a layout does not wait for a
    rename). The user can retry it or discard it after the list of what is lost
    (`src/services/sync/resolution.ts`, `ProtectedStores.outbox`). A discarded record that the
    cloud never had is removed from the device, one it has goes back to its cloud version at the
    next pull. A world deletion removes the operations of that world that are still queued
    instead of waiting for them. A world name or scenario changed on another device since this
    one saw it is held (`blocked`, `revision_conflict`) and the app shows both versions with "Keep
    mine", "Use cloud version" and, for a scenario, "Keep both" (`src/app/sync/ConflictDialog.tsx`,
    `src/services/sync/conflicts.ts`). Layout moves are merged by the push (design 5.9): this device's moves go on top of the
    newest cloud layout and nodes it did not move keep the cloud values, up to three attempts.
    After three stale answers the operation is `failed` ("Layout changed elsewhere. Reload to
    merge."), no move is lost, and "Sync now" or Retry merges again. A "Restore previous layout"
    swaps with the previous layout the account holds when the operation is sent; if another device
    saved in between, that is the layout before the other device's save, not necessarily the one
    this device saw.
  - A corrupt record is quarantined and listed; it does not block other operations.
  - On each sync that ends in a complete pull, an `uploading` world older than 24 hours is removed
    by its owner only if this account has no copy of it and no operation for it.
- **A pull follows the push.** `src/services/sync/pull.ts` lists the cloud's worlds, stores new and
  changed ones, downloads a world's entities and relationships once (the dataset hash is checked),
  merges scenarios, layouts and provenance records, and never replaces a record that has queued
  operations. A world deleted in the cloud is removed from the device. If it still has queued
  operations they are held (`blocked`, `deleted_in_cloud`) and the header offers "Discard this world
  on this device"; Backup & Data can still export it.
- **Content that must never change.** A world, a provenance event, a transaction or a check that the
  account holds with other content than the device under the same id is never overwritten on either
  side. The pull reports it (an `integrity` problem, same class as a failed dataset hash check), does
  not store "Last synced", and the header shows a notice that says nothing was overwritten and how to
  choose a side (export a backup first, or clear local data and sync again).
- **Reads come from the device.** `src/services/sync/cacheThrough.ts`: a world stored on the device
  opens offline. A world the cloud has but the device has not downloaded yet is fetched when
  online; offline it says it is not on this device. Results and reports are immutable and are
  fetched when their scenario or world is opened.
- **What the UI says.** A saved world shows "Saved on this device, will sync" until its upload has
  been confirmed, then "Cloud: synced". Records and scenarios say "Saved on this device, will sync to
  your account." "Saved to your account" is shown only where the cloud confirmed the write before
  the call returned (the stage 2 stores used in unit tests). The header chip shows pending changes,
  offline, cloud unavailable, needs attention, or "Sync: synced" after a complete pull with an empty
  queue.
- **Saved reports can be deleted offline.** The report goes from the device at once and a queued
  `report.delete` removes it from the account on the next sync. A report whose insert is still
  queued is simply dropped. While a deletion waits, the account's copy is not stored on the device
  again.
- **Cloud backups.** "Save backup to my account" (Backup & Data) reserves a `world_backups` row,
  uploads the file to `backups/<user>/<id>.dataworld.json[.gz]`, then marks the row uploaded, and
  deletes the reserved row if the upload fails. The steps are direct calls, not queued: the upload
  needs a connection, like keeping an original CSV. The `backup.*` outbox kinds exist for replays by
  a script and for a deleted world: a queued backup step outlives its world, and a queued
  `backup.reserve` loses the world, because the cloud sets `world_backups.world_id` to null.
- **Exceptions that need a connection.** Keeping original CSV files, saving, listing, downloading and
  deleting cloud backups (Storage), deleting a world that has kept files (Storage), "Delete all my data" and "Check
  stored files". Each one reaches the cloud directly.
- **The sample stays in this session.** The bundled sample loads into an in-memory set
  (`src/services/worlds/sessionOverlay.ts`) and is lost on reload, as the "Bundled sample: this
  session only" badge says. Provenance records are not offered for it: the form is disabled with a
  reason. "Save a copy to my account" (world switcher, Manage worlds) saves a new world on the device
  and queues it. The copy keeps `is_synthetic = true`, the name, and the label "Sample copy", and it
  does take records.
- **Without a local data service (unit tests only)** `createCloudStores` keeps the stage 2
  write-through: no device copy, a failed save is reported and not queued. Real builds always have
  the local data service. If the browser cannot store data (IndexedDB unavailable) the user's data
  lives in memory for the session, nothing is queued, and nothing is synced.

## Startup and failure behaviour

`src/main.tsx` calls `startApp` (`src/app/startup.ts`):

1. It puts a plain "Loading Data World…" placeholder in the page root, so a slow network does not
   show a blank page.
2. It loads the cloud code chunk (`src/app/auth/buildAppCloud.ts`, a dynamic import, so viem and the
   cloud repositories stay out of the entry chunk) and builds the backend from
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. The chunk is part of the precached public
   shell (`scripts/lib/shell-manifest.ts`), so the shell still starts offline.
3. If that works, the app mounts with the backend.
4. If the variables are missing or invalid (`not_configured`), or the chunk cannot be loaded
   (`load_failed`), the app mounts with a service that cannot sign anyone in and a visible notice
   (`CloudUnavailableNotice`): "Cloud storage is not configured..." or "Cloud storage could not be
   loaded..." with a Reload button. The app does not fall back to local storage and no signed-in
   session starts without the cloud. If Supabase is configured but unreachable, the existing
   "Cloud unavailable" messages apply (login, world list with retry).

## Tests and the e2e build

Vitest tests and the e2e build use the in-repo fake backend (`src/testing/fakeCloud.ts`,
`fakeSupabase.ts`, `fakeStorage.ts`), never Supabase. The e2e build (`vite build --mode e2e`) swaps
the entry for `src/testing/e2e/main.tsx`, which already installs the fake auth service and now also
installs the fake cloud (`src/testing/e2e/e2eCloud.ts`, hook `window.__DW_E2E_CLOUD__` with `failNext`
and `rows`). The fake project keeps its rows in `sessionStorage` when the page is hidden, so a
reload of the tab sees the same project (another tab starts an empty one; stored files are not
kept). While `navigator.onLine` is false every call fails like a lost network, so the runner meets
an unreachable cloud as it would offline, and the device keeps the changes. None of this ships: the boundary
check keeps `index.html` from reaching `src/testing`, `npm run check:chunks` rejects `src/testing`
in the entry closure, and `npm run scan:dist` fails on `__DW_E2E_`, `FakeAuthService` or a
`src/testing/` path in `dist/`.

## What the UI offers

- Import: "Keep a copy of the original CSV file(s) in my account" is available (default off). The
  world is created first; keeping each file is a separate step whose failure never undoes the world.
- World switcher: worlds are listed as "Saved on this device, will sync" (not uploaded yet),
  "Cloud: changes pending" or "Cloud: synced". "Manage worlds" offers rename, delete and (for the
  sample) "Save a copy to my account". Deleting a world states that provenance events
  are kept and stay listed with no world.
- Account, Data and storage: "Check stored files".
- Header: a capacity notice when the platform refuses a write as full or restricted, and the
  administrator's `app_notices` banner. Both are described in the README runbook and in
  [capacity-signals.md](capacity-signals.md).

## Files

| File                                    | Role                                                                                                      |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `src/app/auth/createAppCloud.ts`        | Imports the builder and reports a backend or the reason there is none                                     |
| `src/app/startup.ts`                    | Loading placeholder, then mount with the backend or with the "unavailable" notice                         |
| `src/testing/e2e/e2eCloud.ts`           | The fake backend for the e2e build only                                                                   |
| `src/app/auth/buildAppCloud.ts`         | Builds the backend from the real client (loaded by dynamic import, so viem stays out of the entry bundle) |
| `src/adapters/cloud/cloudBackend.ts`    | Repositories and file services per signed-in user                                                         |
| `src/services/worlds/sessionOverlay.ts` | Routing between the session set and the device                                                            |
| `src/state/protectedStores.ts`          | `createSyncedStores`: the bundle of a user in this mode (`createCloudStores` is the stage 2 fallback)     |
| `src/state/syncController.ts`           | Triggers, push then pull, the minimal sync state                                                          |
| `src/services/sync/`                    | Operation registry, runner, push handlers, pull, cache-through reads                                      |
| `src/adapters/local/outbox.ts`          | The outbox store, written in the transaction of the local write                                           |
| `src/app/worlds/WorldManager.tsx`       | Rename, delete, save a copy                                                                               |
