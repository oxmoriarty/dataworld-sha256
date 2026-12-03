# Cloud mode (build switch for cloud worlds)

Status: built against the in-repo fakes. The Supabase project does not exist yet and the
migrations are not applied (P16.5, owner task), so nothing here has run against a live project. The
live checks are in [pending-live-checks.md](pending-live-checks.md).

## What the switch does

`VITE_CLOUD_WORLDS=on` at build time makes the app write worlds through to Supabase (design 5.12,
stage 2: online write-through). Any other value, or no value, leaves the app exactly as it is today:
worlds live in the user's IndexedDB database (P17.3) or in memory. The default is off. The variable
is read once, in `src/app/auth/createAppCloud.ts` (`loadAppCloud`, called from `src/main.tsx`), and it never turns on by itself when the
Supabase variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`) are missing or invalid.

The e2e build and every test leave it off. There is no run-time toggle and no per-user choice.

## Why it is a switch

Stage 2 needs a decision that belongs to the owner: which backend the app uses before the outbox
and sync exist (stages 3 and later, P17.5 onward). With the switch on:

- **Worlds are cloud-only.** An import is saved by `createWorld` on the cloud repository. A failed
  save is reported and the import stays on screen; nothing is queued and no copy is kept on this
  device. Offline, saving is refused with a reason.
- **The sample stays in this session.** The bundled sample loads into an in-memory set
  (`src/services/worlds/sessionOverlay.ts`) and is lost on reload, as the "Bundled sample: this
  session only" badge says. "Save a copy to my account" (world switcher, Manage worlds) writes a new
  world to the cloud. The copy keeps `is_synthetic = true`, the name, and the label "Sample copy".
- **Routing.** The repositories the app reads through send `worlds` and `layouts` to the session set
  for the sample and to the cloud for every other world. `scenarios` and `provenance` go to the cloud
  directly; no live screen calls them yet (P16.9 and P16.10 add the screens), and the cloud refuses a
  scenario for a world that exists only in the session.
- **IndexedDB still serves the import draft and "Clear local data".** The local database is not
  used for worlds in this mode, so the worlds of a user who used the app with the switch off are not
  shown with it on, and the reverse.

Switching the same build between modes for the same users is not a supported migration path. Whether
stage 2 ships with this switch on, or waits for the local-first sync stages, is the owner's decision.

## What changes in the UI when it is on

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
| `src/app/auth/createAppCloud.ts`        | Reads the switch; imports the builder only when it is on                                                  |
| `src/app/auth/buildAppCloud.ts`         | Builds the backend from the real client (loaded by dynamic import, so viem stays out of the entry bundle) |
| `src/adapters/cloud/cloudBackend.ts`    | Repositories and file services per signed-in user                                                         |
| `src/services/worlds/sessionOverlay.ts` | Routing between the session set and the cloud                                                             |
| `src/state/protectedStores.ts`          | `createCloudStores`: the bundle of a user in this mode                                                    |
| `src/app/worlds/WorldManager.tsx`       | Rename, delete, save a copy                                                                               |
