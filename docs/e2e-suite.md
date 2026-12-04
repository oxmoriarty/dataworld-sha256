# End-to-end suite

The Playwright suite in `e2e/` (P13.2, with the wallet independence tests of P11.9). It runs against
the production build (offline shell and update specs) and the e2e build (`npm run build:e2e`, which
swaps Supabase for the auth double and the in-page fake project). `npm run test:e2e` builds both
first.

## No real network

- `playwright.config.ts` starts Chromium with `--host-resolver-rules`, so every host except the
  local test server fails to resolve. A request that a test did not answer cannot leave the machine.
- New specs record requests with `e2e/support/network.ts`. It lets the test site through, answers
  the one public RPC URL (`https://sepolia.base.org/`) with scripted JSON-RPC results, and aborts and
  lists everything else in `external`. Specs assert `external` is empty. The recorder also lists
  Supabase-looking paths (`dataEndpoints`) and every RPC method (`rpc`).
- `network-guard.spec.ts` proves both mechanisms. The resolver rule cannot be proven from a machine
  that has no network, so its test shows that the request fails, not why.
- Wallet tests install a mock EIP-1193 provider (`e2e/support/wallet.ts`) and record every request it
  receives. Nothing touches a real wallet.

## Scenario map (P13.2)

| Scenario                       | Spec and tests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Register or log in             | `auth-flow.spec.ts`: "registers, verifies the email, logs in, and reaches the dashboard"; "a registration the form rejects sends nothing and names the problem"; "signing out and logging in again works, and a protected path returns to login first"; "the login form says it needs a connection while the browser is offline". `route-guard.spec.ts` "the six session states on /app" and "session changes while the page is open". `csp-smoke.spec.ts` "serves the policy and the rewrite, and the public pages and service worker run with no violation" (the login form reaches the Supabase host the policy allows).                                                                      |
| Sample flow, request recording | `sample-flow.spec.ts` "register, load the sample, explore, simulate and report with only the test site contacted". `scenario-workflow.spec.ts` "load sample, run bs-02, inspect, compare, and reset by button and Alt+Shift+R". `report-view.spec.ts` (four tests). `csp-smoke.spec.ts` "every protected view loads with the sample world and no violation". `local-drafts.spec.ts` "a saved world is kept on the device: Explorer, Scenario Lab and Reports work offline with no requests".                                                                                                                                                                                                     |
| Import with errors             | `import-errors.spec.ts`: "lists the problems with their rows, blocks the import, and lets the user skip invalid rows" (duplicate key, missing key, unknown endpoint, HTML in a cell, axe); "a corrected file replaces the bad one and the issues go away"; "a file with no usable header, and a file that is not text, are refused with nothing imported". `import-ui.spec.ts` (two tests), `csv-worker.spec.ts` (50,000 rows in the worker).                                                                                                                                                                                                                                                    |
| Keyboard path                  | `keyboard-path.spec.ts` "log in, load the sample, run a scenario and read the report without a pointer" (skip link, navigation, form typing, checkbox, visible focus at every stop, axe on each page). `explorer-keyboard.spec.ts` (three tests, including axe).                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Offline flows                  | `offline-flows.spec.ts` "every capability of R-16.3 works offline from the device, and what was made offline syncs afterwards" (explore and move a node, simulate, save scenario and report, create a record with "Pending sync", export backup and verification bundle, blocked controls with reasons, no request offline, labels gone after reconnect). `local-drafts.spec.ts` (offline save and reconnect, rejected push, world not on the device), `scenario-lab.spec.ts` and `scenario-workflow.spec.ts` offline tests, `offline-shell.spec.ts` (shell, precache, guard), `local-data.spec.ts` "with the cloud unreachable the default is keep, and purging needs a separate confirmation". |
| Two-profile sync check         | `two-profiles.spec.ts` "a second profile with empty storage sees the world, the scenario and the record of the first". The e2e fake project lives in one tab, so the test carries the first profile's saved rows to the second context (see the spec header). The live version is P17.18.                                                                                                                                                                                                                                                                                                                                                                                                        |
| Fresh-profile restore          | `backup-restore.spec.ts` "exports a world with a provenance record and restores it in a fresh profile after login" and "refuses a damaged backup without saving anything". `two-profiles.spec.ts` covers a fresh profile that gets its data from the account.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Cloud backups                  | `cloud-backups.spec.ts` "saves a backup to the account, lists it, downloads it, restores from it and deletes it" and "goes offline: the cloud backup controls say they need a connection and the download still works".                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Anonymous route denial         | `route-guard.spec.ts` "anonymous visitors" (one test per protected route: redirect, no application UI, no protected chunk requested), "IndexedDB is untouched before a session", "unsafe next values". `offline-shell.spec.ts` "Test 4: cached assets do not bypass the authentication guard". `cloud-startup.spec.ts` (no sign-in without the cloud chunk).                                                                                                                                                                                                                                                                                                                                     |
| Bundle verification, logged in | `verify-bundle.spec.ts` (five tests, every Supabase endpoint blocked and asserted unused).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Accessibility (axe)            | `keyboard-path.spec.ts`, `import-errors.spec.ts`, `explorer-keyboard.spec.ts`, and the component tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## Wallet independence (P11.9)

`wallet-independence.spec.ts`, on pages where `window.ethereum` is a counting getter and EIP-6963
discovery requests are counted. Both counts must stay zero until the user opens the picker.

| Requirement                                              | Test                                                                                                                                                                                                                             |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registration, login with no wallet provider              | "with no wallet provider on the page › registration, email verification and login complete"                                                                                                                                      |
| Import, simulation, report                               | "… › import, simulation and report complete"                                                                                                                                                                                     |
| Event creation, backup and restore                       | "… › event creation, backup and restore complete, and Submit says a wallet is needed"                                                                                                                                            |
| Bundle verification                                      | "… › bundle verification completes against the chain" (only `eth_chainId`, `eth_getCode`, `eth_blockNumber`, `eth_call`)                                                                                                         |
| The probe is live                                        | "probe control › opening the wallet picker is the one action that looks for a wallet"                                                                                                                                            |
| Connecting sends no transaction                          | "with a mock EIP-1193 wallet › connecting asks for accounts and the chain id and sends no transaction"                                                                                                                           |
| Exactly one transaction after one Submit                 | "… › one Submit sends nothing until confirmed, and a second click on Confirm still sends one transaction" and `anchor.spec.ts` "one Submit and one confirmation make exactly one transaction, and only the hash goes to the RPC" |
| Logout resets the wallet; reload returns to disconnected | "… › signing out resets the wallet and signing in again does not reconnect it"; "… › a reload returns to disconnected and does not ask the wallet to reconnect"                                                                  |

Unit suites: `src/app/walletIndependence.repo.test.tsx` (every protected view renders without
looking for a wallet; only wallet discovery reads `window.ethereum`, only the wallet session
requests accounts, only the anchor adapter sends a transaction, discovery starts only from the
picker), `src/adapters/chain/walletSession.test.ts` ("never sends a transaction or a signing
request"), `src/services/provenance/anchorEvent.test.ts` and `src/app/protected/provenance/AnchorControls.test.tsx`
(one send per confirmed submit), `src/state/wallet.test.tsx` (reset on logout), and
`src/app/protected/Provenance.test.tsx` (no read of `window.ethereum`).

## Running

```
npm run test:e2e                 # builds dist and dist-e2e, then runs everything
npx playwright test e2e/auth-flow.spec.ts   # one spec, after the builds exist
```

`explorer-scale.spec.ts` is skipped unless `DW_BENCH_EXPLORER=1` (`npm run bench:explorer`).

## Limits

- The e2e build uses the auth double and an in-page fake project. The specs prove the browser flows
  and the request behaviour, not the behaviour of Supabase. Live counterparts are listed in
  `docs/pending-live-checks.md` (P13.2 and P11.9 section).
- The auth double keeps its session in the page, so a full page load ends it unless the test starts
  signed in (`startSignedIn`). Specs that register through the form move with in-app navigation.
- The test has no service worker for most specs, so route chunks are loaded before going offline.
