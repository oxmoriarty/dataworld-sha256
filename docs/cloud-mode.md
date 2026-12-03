# Cloud mode

Status: built against the in-repo fakes. The Supabase project does not exist yet and the
migrations are not applied (P16.5, owner task), so nothing here has run against a live project. The
live checks are in [pending-live-checks.md](pending-live-checks.md).

## Cloud mode is always on

Owner decision, design 16 item 1: a signed-in user's worlds are saved to Supabase. There is no build
switch, no run-time toggle and no per-user choice (the interim `VITE_CLOUD_WORLDS` variable was
removed). Until the sync stages (P17.5 onward) exist, saving is the stage 2 write-through of design
5.12:

- **Worlds are cloud-only.** An import is saved by `createWorld` on the cloud repository. A failed
  save is reported and the import stays on screen; nothing is queued and no copy is kept on this
  device. Offline, saving is refused with a reason. After sync, every world will also be kept on the
  device and synced.
- **The sample stays in this session.** The bundled sample loads into an in-memory set
  (`src/services/worlds/sessionOverlay.ts`) and is lost on reload, as the "Bundled sample: this
  session only" badge says. Provenance records are not offered for it: the form is disabled with a
  reason. "Save a copy to my account" (world switcher, Manage worlds) writes a new world to the
  cloud. The copy keeps `is_synthetic = true`, the name, and the label "Sample copy", and it does
  take records.
- **Routing.** The repositories the app reads through send `worlds` and `layouts` to the session set
  for the sample and to the cloud for every other world. `scenarios` and `provenance` go to the cloud
  directly; no live screen calls them yet (P16.9 and P16.10 add the screens), and the cloud refuses a
  scenario for a world that exists only in the session.
- **IndexedDB serves only the import draft and "Clear local data".** The P17 local repositories
  (`src/adapters/local`) stay in the code and will be the device cache once sync lands, but worlds and
  layouts are not saved there in real builds.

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
kept). While `navigator.onLine` is false every call fails like a lost network, so offline saves are
refused as they would be. None of this ships: the boundary
check keeps `index.html` from reaching `src/testing`, `npm run check:chunks` rejects `src/testing`
in the entry closure, and `npm run scan:dist` fails on `__DW_E2E_`, `FakeAuthService` or a
`src/testing/` path in `dist/`.

## What the UI offers

- Import: "Keep a copy of the original CSV file(s) in my account" is available (default off). The
  world is created first; keeping each file is a separate step whose failure never undoes the world.
- World switcher: cloud worlds are listed as "Cloud: synced". "Manage worlds" offers rename, delete
  and (for the sample) "Save a copy to my account". Deleting a world states that provenance events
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
| `src/services/worlds/sessionOverlay.ts` | Routing between the session set and the cloud                                                             |
| `src/state/protectedStores.ts`          | `createCloudStores`: the bundle of a user in this mode                                                    |
| `src/app/worlds/WorldManager.tsx`       | Rename, delete, save a copy                                                                               |
