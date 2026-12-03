# Offline application shell (spike)

Scope: the public shell loads offline after one online visit. This is **not** offline support
for the application. Protected views, user data, the IndexedDB cache and the outbox are later
tasks (R-16.2 onward). Offline, the first authenticated visit still cannot work (R-16.1 AC4), and
with no stored session only the public pages are shown, with a notice that login needs a
connection (R-16.1 AC5).

## Decision: vite-plugin-pwa 2.0.0 with a hand-written worker

`vite-plugin-pwa` 2.0.0 works with the project's Vite 8.4.0, so it is used and Vite is not
changed. Evidence, gathered from the installed package and a real build:

- Package metadata (`npm view vite-plugin-pwa@2.0.0`): peer `vite` is `^3.1.0 || ... || ^8.0.0`;
  peers `workbox-build` and `workbox-window` are `^7.4.1`; Node `>=20.19.0` (project uses 22).
  Both Workbox peers are pinned at 7.4.1 in `devDependencies`.
- Types: `vite.config.ts` type-checks under TypeScript 6.0.3 strict settings with `VitePWA`
  and `manifestTransforms`.
- Build: `npm run build` runs the plugin's `injectManifest` strategy. It builds `src/sw/sw.ts`
  with Vite 8 (Rolldown), writes `dist/sw.js`, and injects the precache list.
- One non-fatal warning appears while the plugin builds the worker:
  `inlineDynamicImports option is deprecated, please use codeSplitting: false instead`. The
  plugin sets this option internally (`vite-build-*.js`). It has no effect on the output and
  should disappear when the plugin adapts to Rolldown's option name.
- Browser behaviour is covered by the Playwright tests below, which ran in Chromium against the
  production build.

Only the plugin's `injectManifest` strategy is used. The worker logic is hand-written (about
200 lines, no Workbox runtime modules), because the caching rules (authenticated-window gate,
content-type checks, never-cache list) are specific to this app and must be unit tested.
`generateSW` and the web app manifest are not used. No other PWA package is added.

## Public-shell precache policy

The precache list is the output of `selectPublicShell` (`scripts/lib/shell-manifest.ts`),
applied in `vite.config.ts` through `manifestTransforms`:

- `index.html`
- the entry chunk, its stylesheet and everything it imports statically
- the chunks of `src/app/public/**` pages and what they import statically
- the cloud backend builder chunk (`src/app/auth/buildAppCloud.ts`) and what it imports statically
  (the Keccak library chunk). Cloud mode is always on, so the entry loads it at start; without it in
  the precache the shell could not start offline. It holds code only, no user data.

The list below was written before the builder chunk (about 53 kB) and the Keccak library chunk it imports (about 287 kB, viem) joined it, so the real count is higher. Earlier list: `index.html`, `assets/index-*.js`, `assets/index-*.css`,
`assets/ViewStub-*.js` (shared stub layout), and the seven public pages (`Landing`, `Login`,
`Register`, `VerifyEmail`, `ForgotPassword`, `ResetPassword`, `Privacy`).

Excluded: every `src/app/protected/**` chunk, sample CSV files, any non-chunk emitted file, source
maps (none are emitted), external URLs, and anything under `src/testing/`. The build fails if a
chunk in the shell contains a module from `src/app/protected/`, `src/testing/` or `samples/`.

## Runtime-cache eligibility and the authentication gate

Rules (all in `src/sw/policy.ts`, applied in `src/sw/sw.ts`):

1. Candidates: same-origin `GET` requests for `assets/<name>.js|css` (lazy protected bundles)
   and `samples/<name>.csv`, with no query string or fragment.
2. The requesting window must have announced an authenticated session. The page sends
   `{ type: 'dw/session', authenticated }` (`src/app/pwa/ServiceWorkerUi.tsx`, driven by the
   `SessionStore` status `authenticated` or `authenticated-offline`). The worker records the
   window's client id in memory and acknowledges. Requests from other windows, and requests
   from a window the worker has not heard from, are passed to the network and stored nowhere.
   After a worker restart the set is empty (fail closed); the worker asks windows to announce
   again, so caching resumes on later requests.
3. Only responses with status 200, type `basic`, a content type matching the asset kind
   (JavaScript, CSS or CSV/plain text), and no `no-store`, `private`, `Vary: *` or `Set-Cookie`
   are stored. HTML is never stored, which stops a host that rewrites missing paths to
   `index.html` from filling the cache.
4. Cached runtime entries are served only to a window that announced a session.
5. A cache read or write failure falls back to the network and never raises an error to the page.

The announcement gates cache population. It is not a security control: the route guard and
Row Level Security remain the access controls, and the cached files are public static assets
(D5). A cached protected bundle gives no access to protected data or UI.

Caches: `dw-shell-<buildId>` and `dw-runtime-<buildId>`. `buildId` is a hash of the precache
list, so it changes whenever any shell file changes.

## Never cached

Cross-origin requests (including any Supabase host and the RPC host), any path with an `auth`,
`rest`, `rpc`, `storage`, `functions`, `realtime`, `graphql`, `api` or `v1` segment, non-`GET`
methods, URLs with query strings, protected HTML documents and navigation responses, opaque and
error responses. These requests are not intercepted by the worker at all.

## Navigation and offline behaviour

Navigation is network first. If the network fails, the worker serves the precached
`index.html` (the public shell). The app then runs its own route guard, so `/app/...` offline
redirects to `/login` and no protected view or data is shown. Unknown or unavailable assets
answer `504` instead of hanging. While offline the app shows a notice that only public pages are
available.

## Update prompt

A new worker installs but waits (`skipWaiting` is never called on install). The page shows a
status banner: "A new version of Data World is available. Updating reloads the page, so save your
work first." with **Update now** and **Later**. Only **Update now** sends `dw/skip-waiting`, and
the page reloads once, after the new worker takes control, and only because the user asked.
**Later** hides the banner for that page load. Nothing reloads in the background. Install and
activation do not touch the open page. The first install claims the page without a reload.
Blocking the update while the outbox has work in progress (R-16.1 AC3) is not built yet. The
outbox exists since P17.5, and the update prompt already says to save your work first.

## Cache lifecycle and cleanup

- Install: the shell cache for the new build id is filled. A failed fetch fails the install, and
  the previous worker stays in charge.
- Activate (after the user chose to update, or on first install): caches whose name starts with
  `dw-shell-` or `dw-runtime-` and that do not belong to the current build id are deleted. Other
  caches, IndexedDB databases (such as `dataworld:<userId>`) and storage are not touched.
- The runtime cache is versioned with the build, so an update discards it. Protected bundles are
  cached again on the next authenticated load.

## Tests and results

Unit tests (Vitest): `src/sw/policy.test.ts`, `src/app/pwa/*.test.ts(x)`,
`scripts/lib/shell-manifest.test.ts`.

Playwright (`npm run test:e2e`, Chromium, production build, local static server with a fake
backend; no Supabase or chain access). Specs are in `e2e/`.

| Test                                                                             | Spec                       | Result |
| -------------------------------------------------------------------------------- | -------------------------- | ------ |
| 1 Public shell offline reload (no page request reaches the server while offline) | `offline-shell.spec.ts`    | pass   |
| 2 Precache exclusion, from the generated `dist/sw.js` and the browser cache      | `offline-shell.spec.ts`    | pass   |
| 3 Runtime-cache restrictions                                                     | `runtime-cache.spec.ts`    | pass   |
| 4 Authentication boundary                                                        | `offline-shell.spec.ts`    | pass   |
| 5 Update prompt never forces a reload (and 5b, user-chosen update)               | `update-lifecycle.spec.ts` | pass   |
| 6 Cache lifecycle, version change, cleanup, unrelated data kept                  | `update-lifecycle.spec.ts` | pass   |

Test 1 ignores the browser's own `/sw.js` update checks (marked `Service-Worker: script`).
Chromium sends them from the browser process shortly after a navigation, and
`context.setOffline()` does not block them, so one may reach the server during the offline
part of the test. Every other request fails the test, and the failure lists its path.

Mutation checks: making every window count as authenticated fails tests 3 and 4; calling
`skipWaiting` on install fails tests 5, 5b and 6.

## Known limitations and deferred work

- The offline and runtime-cache specs stand in for a signed-in window by sending the same
  message the app sends. In the app, `ServiceWorkerUi` derives that flag from the session store.
- The runtime-cache gate is in worker memory and a window announces itself; a restarted worker
  does not cache until the window announces again.
- Logout with purge deletes the `dw-runtime-*` caches from the page (P17.2); "keep" and "Clear local data" leave them. The session flag sent to the worker turns false when the session ends. The outbox runner and the pull run in the page (sync stage 3, `docs/cloud-mode.md`), not in the worker; there is no background sync and no session persistence.
- Protected bundles and samples are not available offline until an authenticated online load of
  the current version has happened. After an update they must be loaded again.
- Service workers require HTTPS or localhost. The worker is registered in production builds only.
- The sample CSVs are real files at `<base>samples/entities.csv` and `samples/relationships.csv`
  (copied from `src/data/sample/` by the `dataworld:sample-files` plugin in `vite.config.ts`, also
  in `build:e2e`; served in dev by middleware). They are not precached and are runtime-cached only
  after an authenticated announce. `npm run check:chunks` fails when sample content is inside any
  built script, a chunk holds a `src/data/sample/` module, or the precache list names a sample.
- The Playwright suite runs in CI as a blocking step (`.github/workflows/ci.yml`). Locally:
  `npx playwright install chromium`, then `npm run test:e2e`.
- The `inlineDynamicImports` deprecation warning from the plugin (see above).
- P1.7 (public asset scan) is separate and will also check `dist/sw.js`.

## Route gate and e2e build (P15.4)

`AuthGate` (`src/app/AuthGate.tsx`) turns the session store into a route guard
(`src/app/router/authGuard.ts`). Protected views are created, and their lazy `load()` called,
only after the guard allows the path.

| Session state                | `/app` and `/app/*`                         | `/login`, `/register`, `/verify-email`, `/forgot-password` | `/reset-password`  |
| ---------------------------- | ------------------------------------------- | ---------------------------------------------------------- | ------------------ |
| `initializing`               | Neutral "Checking your session", no import  | Shown                                                      | Neutral status     |
| `unauthenticated`            | Redirect to `/login?next=<path>`            | Shown                                                      | Redirect to login  |
| `authenticated` / `-offline` | Allowed, inside `ProtectedStoresGate`       | Redirect to the sanitised `next`, else `/app`              | Redirect to `/app` |
| `expired`                    | Redirect to `/login?reason=expired&next=..` | Shown                                                      | Redirect to login  |
| `recovery`                   | Redirect to `/reset-password`               | Shown                                                      | Shown              |

`next` is accepted only as a same-origin path equal to `/app` or under `/app/`
(`src/app/router/safeNext.ts`). Absolute and protocol-relative URLs, backslashes, control
characters, dot segments and encoded or double-encoded variants are rejected.

The production session is created in `src/app/auth/appSession.ts`. Without a valid
`VITE_SUPABASE_*` configuration it uses an auth service that reads as signed out, so the build and
the app work with no backend.

Playwright needs to put the app into each session state. `npm run build:e2e` builds a second
variant into `dist-e2e/` (`vite build --mode e2e`) whose entry is `src/testing/e2e/main.tsx`. It
installs a `FakeAuthService` and `window.__DW_E2E_AUTH__`. Tests set `window.__DW_E2E_INIT__`
with `addInitScript` to choose the start state. `dist/` never contains either, and
`src/testing` stays unreachable from `index.html`. The e2e global setup builds both variants and
runs `npm run check:chunks`. `e2e/route-guard.spec.ts` uses `dist-e2e/`, the other specs use `dist/`.

The entry chunk now includes the Supabase SDK, so the precached shell is larger than before
(about 474 KiB instead of 247 KiB). It must be precached, because the session read runs before
any page can be shown and must work offline.
