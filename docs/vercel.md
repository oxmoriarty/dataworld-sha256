# Vercel deployment settings (P14.3)

`vercel.json` in the repository root holds the build settings, the single-page-app rewrite and the
security headers. Nothing here has been deployed. The Vercel account and the repository connection
are owner tasks (**[USER]** in P14.3).

## Project settings

| Setting          | Value                         | Source                                    |
| ---------------- | ----------------------------- | ----------------------------------------- |
| Framework preset | Other (none)                  | `"framework": null`                       |
| Root directory   | repository root               | Vercel project setting                    |
| Install command  | `npm ci`                      | `installCommand`                          |
| Build command    | `npm run build`               | `buildCommand`                            |
| Output directory | `dist`                        | `outputDirectory`                         |
| Node.js version  | 22.x (the repository pins 22) | Vercel project setting; `.nvmrc`, engines |

`npm run build` runs `check:supabase-env` (fails if a secret is in a `VITE_` variable or `.env*`
file), `tsc --noEmit` and `vite build`. Only the contents of `dist/` are served: the HTML, the
hashed scripts and styles, `sw.js` and `samples/*.csv`. `docs/`, `supabase/`, `contracts/`,
`src/testing/`, `.env*` files and source maps are not in `dist/` (design 12.8). `npm run scan:dist`
checks that after every build.

## Environment variables

Set these in the Vercel project (Production and Preview). All four are public: Vite compiles them
into the scripts every visitor downloads.

| Variable                        | Required      | Value                                                                                                                         |
| ------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`             | yes           | `https://<project-ref>.supabase.co`                                                                                           |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | yes           | The publishable key (`sb_publishable_...`)                                                                                    |
| `VITE_REGISTRY_ADDRESS`         | for anchoring | `0xEDA624369a8Cf519Fc962A6F4F441723C0CD2860` (Base Sepolia, see `deployments/base-sepolia.json`). Without it anchoring is off |
| `VITE_BASE_RPC_URL`             | no            | Defaults to `https://sepolia.base.org`. See the CSP note below                                                                |

No other variable is needed. Never add the Supabase secret key, a service-role key, a database
password, SMTP credentials or a wallet key to Vercel (R-13.5, R-19.7). No database credential is
stored in Vercel or CI.

## Single-page-app rewrite

The app routes by path (`/login`, `/app/verify`, ...), so a direct visit or a reload must return
`index.html`. The rewrite sends every path to `/index.html` except:

- `/assets/*` (hashed scripts and styles), `/samples/*`, `/icons/*`
- `/sw.js` (the service worker; it is registered with scope `/`, see `docs/offline-shell.md`)
- anything starting with `manifest` or `favicon`
- any path whose last segment has a file extension

A missing file in those groups answers 404 and not HTML. This matters for the service worker: it
never stores HTML from a runtime request, and a missing script must not turn into a page of HTML
that the browser then fails to run. Vercel serves existing files before it applies rewrites.

The app has no web app manifest and no icon files today. The exclusions are there so adding them
does not change the rewrite.

## Headers

Sent on every path:

| Header                      | Value                                                                                                           |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy`   | see below                                                                                                       |
| `X-Content-Type-Options`    | `nosniff`                                                                                                       |
| `Referrer-Policy`           | `no-referrer`                                                                                                   |
| `Permissions-Policy`        | `accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()` |
| `X-Frame-Options`           | `DENY` (old browsers; the CSP `frame-ancestors` is the current control)                                         |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` (no `preload`, which is a commitment the owner has not asked for)         |

Also: `/assets/*` gets `Cache-Control: public, max-age=31536000, immutable` (the file names carry a
content hash), and `/sw.js` gets `Cache-Control: no-cache` so a new worker is found on the next
visit.

### Content-Security-Policy

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://*.supabase.co https://sepolia.base.org; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

| Directive                                      | Why                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `script-src 'self'`                            | No `'unsafe-inline'` and no `'unsafe-eval'`. The built HTML has one external module script (see below). |
| `style-src 'self'`                             | The build emits one stylesheet per entry and per lazy view, all external files.                         |
| `img-src 'self' data:`                         | `data:` is for EIP-6963 wallet icons, which are `data:` URIs by that standard.                          |
| `connect-src`                                  | The app origin (sample CSVs), the Supabase project and the RPC host. Nothing else (R-19.2 AC1).         |
| `worker-src 'self'`                            | The service worker `/sw.js` and the CSV parser worker, both files on the app origin.                    |
| `frame-ancestors 'none'`                       | The app cannot be framed.                                                                               |
| `object-src 'none'`, `base-uri`, `form-action` | Close the usual injection routes.                                                                       |

`https://*.supabase.co` is the **only wildcard**. It is wider than needed because the project
reference is not in this repository. Before the first deployment replace it with the project's own
host, for example `https://abcdefghijklmnopqrst.supabase.co` (the host of `VITE_SUPABASE_URL`).
`scripts/vercel.repo.test.ts` accepts either form. Supabase Realtime is not used (R-19.4 AC2), so
there is no `wss:` source.

If `VITE_BASE_RPC_URL` is set to another provider, add that provider's origin to `connect-src` in
the same change and keep `https://sepolia.base.org` only if it is still used. The app refuses a
non-HTTPS RPC URL, so `http:` sources are never needed.

### Inline scripts and styles

The production `dist/index.html` has no inline script, no inline style, no event-handler attribute
and no resource from another origin. Vite emits `<script type="module" src>`, `<link
rel="modulepreload">` and `<link rel="stylesheet">`, all same-origin. `npm run check:csp` checks
this after a build, and the e2e global setup runs it. The app sets element styles through the DOM
(React and React Flow write `element.style`), which `style-src 'self'` allows; only `style="..."`
markup in HTML is blocked, and there is none. No change to Vite or the app was needed.

## Supabase settings for the deployment

Set the Supabase Site URL and the redirect allow-list to the default Vercel domain as described in
`docs/auth-configuration.md` (sections on Site URL and redirect URLs). No custom domain is bought.

## Checks

| Check                                      | Command                                      |
| ------------------------------------------ | -------------------------------------------- |
| `vercel.json` rewrites, headers and CSP    | `npx vitest run scripts/vercel.repo.test.ts` |
| Built HTML has nothing the CSP would block | `npm run build` then `npm run check:csp`     |
| App runs under the CSP, no violations      | `npx playwright test e2e/csp-smoke.spec.ts`  |
| Public assets contain no secret            | `npm run scan:dist`                          |

`e2e/csp-smoke.spec.ts` serves `dist/` and `dist-e2e/` with the rewrite and headers read from
`vercel.json` (`e2e/support/vercelSite.ts`), loads the public pages, registers the service worker,
logs in against a stubbed Supabase host and visits every protected view, and fails on any
`securitypolicyviolation` event or "Refused to ..." console message. A negative control shows the
collector does see a blocked connection, image and inline script.

CI (`.github/workflows/ci.yml`) is not changed here. Add `npm run check:csp` after the build step.

## Not verified without a deployment

- The rewrite source is a path pattern with one negative-lookahead group. The repository tests model
  it as an anchored regular expression. The first preview deployment should confirm: a deep link
  such as `/app/verify` returns the app, `/assets/missing.js` returns 404, and `/sw.js` is served
  as JavaScript. `curl -I` on the preview shows the headers above.
- The `HSTS` header only has an effect over HTTPS, so it cannot be seen on the local smoke server.
