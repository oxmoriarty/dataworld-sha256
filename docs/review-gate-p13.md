# Review gate P13.6: results and unresolved items

This page is for the owner. It closes task P13.6 of `.kiro/specs/data-world/tasks.md`: "Review
results with you; list unresolved items." Nothing here is new work. It collects what the other
documents already say, and it adds the numbers from a test run made for this gate.

Snapshot: `main` at `811695d` (after the P18.5 cloud backups). Sources: `tasks.md`, `design.md` section 16, and the documents
named in each row below.

Words used on this page:

- **Fake**: a stand-in used by tests instead of the real Supabase project, a real wallet or the
  real network. A test that passes against a fake shows the code does what we wrote. It does not
  show that the real service behaves the same.
- **Live**: against the real Supabase project, the deployed site, a real wallet or real email.
- **Blocking release**: the app should not go to real users until this item is closed or you
  accept it in writing.

## 1. Summary

### 1.1 What is verified

These were run for this gate on `main` at `811695d`, with no network and no Supabase project. The contract tests and the secret scan were re-run on the same tree on 4 December 2026.

| Check                                        | Result                                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Unit and component tests (`npm test`)        | 4,331 passed in 230 test files. One full run had the known ImportFlow flake fail once; the rerun passed (U-18)   |
| Playwright browser tests (`test:e2e`)        | 188 passed, 0 failed (Chromium only), 6.8 minutes                                                                |
| Contract tests (`hardhat test`)              | 26 passed, 0 failed                                                                                              |
| Format check and security checks             | Both pass (section 5)                                                                                            |
| Requirement traceability (`traceability.md`) | 509 acceptance criteria: 349 tested, 34 browser test only, 110 recorded check, 11 requirement level only, 5 gaps |

Reading the traceability numbers:

- 383 of 509 criteria (75%) have an automated test. That is "Tested" plus "E2E only".
- 110 criteria (22%) have no test but have a recorded check, such as a live check or an owner
  task. Those checks **have not been run**. They promise a check, not a result.
- 16 criteria (3%) are weak: 11 are "requirement level only" and 5 are gaps (section 2).
- A criterion marked "Tested" means a test names it. It does not prove the test is thorough.

What the tests cover, in plain terms:

- **Security by reading the code.** `docs/security-review.md` found no High and no Medium finding.
  The database rules in the six migrations match the design on every table and both Storage
  buckets. This was checked by reading and by tests that parse the SQL.
- **Hostile files.** `docs/hostile-input.md` lists tests for bad CSV files, backups and
  verification bundles (poisoned key names, HTML, huge cells, fake file types, spreadsheet
  formula text, zip bombs). One real defect was found and fixed: a backup could carry an
  attribute larger than the importer allows.
- **Error handling.** `docs/error-handling.md`: every message the user sees is fixed text, no
  stack trace is shown, and logs are scrubbed of tokens, passwords and emails. A repository test
  enforces this.
- **The wallet flow.** One click and one approval make exactly one transaction. The app never
  asks for signatures, a private key or a seed phrase. The wallet and the account are independent.
- **The contract on Base Sepolia.** Deployed at
  `0xEDA624369a8Cf519Fc962A6F4F441723C0CD2860` (`deployments/base-sepolia.json`,
  `docs/contract-deployment.md`). All 11 checks of the verification script pass and the on-chain
  code is identical to the build. A smoke test anchored a hash and read it back; a second anchor
  of the same hash was refused. The source code is verified on Sourcify.

### 1.2 What is built, but only checked against fakes

All of this passes its tests. None of it has touched a real Supabase project.

- Cloud saving: upload and read of worlds, scenarios, results, reports, layouts and provenance
  records (P16.7 to P16.10), kept CSV files (P16.11), the world switcher (P16.12), deleting
  application data (P16.14).
- Capacity handling (P16.13). The error shapes it reacts to come from documentation and the
  library source, not from recorded responses (`docs/capacity-signals.md`).
- Offline use and sync: the outbox, push handlers, pull, failure handling, conflict handling,
  multi-tab coordination (P17.5 to P17.17).
- Access rules (RLS, grants, Storage policies). They were compared with the design by reading.
  The suite (89 automated cases, 6 manual checks) and the catalog SQL have never run.
- Login, sign-up and password recovery. They run against a test double of the auth service.
- The Playwright tests. They use a fake project inside the page and a mock wallet. They show the
  browser flows work. They do not show Supabase behaves the same way.

These tasks are unticked in `tasks.md` on purpose: P16.7 to P16.14, P17.5 to P17.7 and P17.12.
Each says "built and tested against the in-repo fakes". The 128 live checks that close them are in
`docs/pending-live-checks.md`.

### 1.3 What cannot be verified until live

- Anything that needs the Supabase project: the access-control suite, private-data protection
  (P13.7), real login, real email, real capacity errors, two-profile sync.
- Anything that needs the deployed site: the real security headers and CSP, the scan of public
  files on the deployed copy (P14.8), the password-recovery return path.
- Anything that needs a real wallet: the anchor from the app's screen (P11.10) and the check of
  that record (P12.4).
- Real email delivery: arrival time, spam placement and the real error shapes (P15.13, P15.14).
- Firefox, Safari and Edge behaviour (R-1.6).

Static checks run for this gate: `npm run format:check` and `npm run check:security`.
Both pass (section 5).

## 2. Unresolved items

"Who acts": **owner** (you), **assistant now** (I can do it before going live), **assistant after
live** (I do it once the project or site exists), **decision** (you choose, section 3).

| ID   | Item                                                                                                                                                                                             | Why it is open                                                                                                                                                                                                                                            | Who acts                             | Blocking release |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------- |
| U-01 | SR-01. The CSP lets the app talk to any `*.supabase.co` host, not only yours                                                                                                                     | The project host is not known yet. Low severity. Replace it in `vercel.json` when the project exists (P14.3)                                                                                                                                              | owner (at deploy)                    | No               |
| U-02 | SR-02. A recovery link makes the app think you are signed in for one moment, then it corrects itself                                                                                             | Seen with the real SDK. It is your own session from your own email link. A fix is proposed but changes a shared contract, so it was not made                                                                                                              | decision (D-1)                       | No               |
| U-03 | SR-03. No `npm audit` for `contracts/` in CI                                                                                                                                                     | The review did not edit `.github/`. The step is non-blocking like the root one. Re-run after Hardhat updates                                                                                                                                              | owner                                | No               |
| U-04 | SR-03. The `zod` advisory (GHSA-mrhx-c7xc-m3w5) in `contracts/` is not mentioned in `docs/contract-static-analysis.md`                                                                           | That page lists only the `ws` advisory. The tool runs on your machine only and is not in the web build                                                                                                                                                    | assistant now                        | No               |
| U-05 | The `ws` advisory (GHSA-37g9-w4hg-h9qr) in the app and in `contracts/`                                                                                                                           | In the app it is accepted. It comes in through `viem` and `ethers`. `npm audit` shows 2 high in production dependencies (`viem`, `ws`). Re-check when `viem` updates                                                                                      | decision (accepted)                  | No               |
| U-06 | SR-06. The result text of a verification does not say the answer comes from one RPC server                                                                                                       | The limit is written in `docs/wallet.md`. Adding a sentence to the screen touches wording tests, so it was left for you                                                                                                                                   | decision (D-2)                       | No               |
| U-07 | SR-08. New tables rely on a `revoke` written per table. Supabase default privileges are not removed schema-wide                                                                                  | No data is exposed today, because RLS denies rows with no policy. An optional migration `0007` makes the rule hold for future tables                                                                                                                      | decision (D-3)                       | No               |
| U-08 | SR-12. RLS, grants and Storage policies are verified by reading only                                                                                                                             | The access-control suite and `supabase/verification/catalog_checks.sql` need the project (P16.5)                                                                                                                                                          | owner, then assistant after live     | Yes              |
| U-09 | P13.7 Private-data protection on the deployed setup: no-session requests refused, second account cannot see the first, buckets private                                                           | Needs the project and the deployed URL. The task says any failure blocks release. P13.5 is ticked although it depends on P13.7                                                                                                                            | owner, assistant after live          | Yes              |
| U-10 | R-1.6 Browser support: Chrome, Edge, Firefox and Safari                                                                                                                                          | Playwright runs one Chromium project (`playwright.config.ts`). No manual pass is recorded. No test, no check and no open task cover it                                                                                                                    | decision (D-4)                       | No               |
| U-11 | R-11.3 AC1 and AC2 (optional source verification: it must not block other work; whether an API key is needed)                                                                                    | Gaps with no test, check or task. They are statements about an optional task, so a short note in `docs/contract-deployment.md` closes them                                                                                                                | assistant now                        | No               |
| U-12 | P18.5 Optional cloud backup (R-18.5 AC1 to AC4)                                                                                                                                                  | Built and tested against the fakes after this summary was first drafted. The live two-account checks (18.5.1 to 18.5.9 in `docs/pending-live-checks.md`) have not run                                                                                     | assistant after live                 | No               |
| U-13 | Eleven criteria with "requirement level only" evidence: R-4.6 AC4, R-8.7 AC6, R-11.2 AC4, AC5, AC7, R-12.1 AC5, R-13.7 AC7, R-14.6 AC8, R-16.6 AC2, R-18.1 AC3, R-18.5 AC3                       | Tests cite the requirement but none names the criterion. Some may be covered in substance. `traceability.md` says each needs a look before release. R-11.2 AC4, AC5, AC7 are probably met by the deployment record                                        | assistant now                        | Yes              |
| U-14 | Capacity signals not seen live (nine points in `docs/capacity-signals.md`, "Still unverified")                                                                                                   | The 402 body shape on each API, whether a 402 on one service reaches the others, the 405 and 503 bodies, a full disk, one guessed message, the 413 body, and the Storage policy error. An unrecognised signal ends as a visible failure and loses no data | assistant after live                 | No               |
| U-15 | `ADMIN_CONTACT` is a placeholder (`src/services/support/adminContact.ts`), and the account-removal procedure has not been run once on a throwaway account (P14.7, live checks 14.7.1 and 14.7.2) | I must not invent a contact. Users need a way to ask for account removal                                                                                                                                                                                  | owner                                | Yes              |
| U-16 | The repository uses the SHA-256 object format, which blocks Vercel's Git integration                                                                                                             | Your plan: move to a SHA-1 repository. History is kept, but push events and pull requests stay on the old repository. Commit ids change in a conversion, so ids quoted in docs (for example `f36ba08` in `security-review.md`) will not match             | owner, then assistant                | Yes              |
| U-17 | Blockscout source verification                                                                                                                                                                   | Blockscout answered 429 (rate limit). The source is verified on Sourcify already, so this is optional. Retry command is in `docs/contract-deployment.md`. Basescan needs an API key and was not used                                                      | owner (optional)                     | No               |
| U-18 | Known flaky UI tests: ImportFlow and Explorer                                                                                                                                                    | Reported to me for this gate and not written down elsewhere in the repository. In this gate's own runs ImportFlow failed once in a full vitest run and passed on rerun; Explorer did not fail. Playwright `retries` is 0, so a flake fails a run          | assistant now                        | No               |
| U-19 | Deviation 16.15: you gave me a testnet key and I deployed with it                                                                                                                                | Accepted in the decision log. The key was only in a gitignored file and was deleted after use, but it is exposed. It must never hold real funds. R-11.2 AC1 otherwise stands: future deployments are run by you and no secret is shared                   | decision (accepted)                  | No               |
| U-20 | `WorldManager` has a `try/finally` with no `catch` on save (`docs/error-handling.md`, Findings)                                                                                                  | An unexpected failure on save shows nothing to the user. It is logged by name and the screen stays usable. Adding a fixed "could not be saved" text changes behaviour, so it was left as a follow-up                                                      | assistant now                        | No               |
| U-21 | P15.10 Email failure messages (`mapAuthEmailError`) are not built                                                                                                                                | Owner task: P15.8 to P15.15 are handled by you, so the assistant does not build or start them                                                                                                                                                             | owner                                | Yes              |
| U-22 | P15.15 SMTP operations runbook (`docs/smtp-operations.md`) does not exist                                                                                                                        | Owner task, like the rest of P15.8 to P15.15                                                                                                                                                                                                              | owner                                | No               |
| U-23 | P15.8 Create the Supabase project and configure Auth (`docs/auth-configuration.md`)                                                                                                              | Owner task. Everything live waits on it. You give me the project URL and the publishable key. Secrets stay with you                                                                                                                                       | owner                                | Yes              |
| U-24 | P15.9 Live auth verification                                                                                                                                                                     | Needs U-23. Use your own team address until SMTP is set                                                                                                                                                                                                   | assistant after live                 | Yes              |
| U-25 | P15.11 to P15.14 Gmail account, App Password, Supabase SMTP, live tests of sign-up and recovery email                                                                                            | Owner tasks. Without custom SMTP, only project team members get email, and only a few messages per hour                                                                                                                                                   | owner                                | Yes              |
| U-26 | P16.5 Review and apply the migrations, one at a time, then run the access-control suite                                                                                                          | Owner task. I apply nothing without your explicit word for each migration. The checklist is P16.16 and `docs/p16-5-runbook.md`                                                                                                                            | owner                                | Yes              |
| U-27 | The 128 live checks in `docs/pending-live-checks.md`, and P17.12, P17.18 live parts                                                                                                              | Each needs the project (and some a second browser profile). They close P16.7 to P16.14, P17.5 to P17.17 and P18.5                                                                                                                                         | assistant after live, owner for some | Yes              |
| U-28 | Stage gates P16.15, P17.10, P17.19                                                                                                                                                               | Each is a review with you after its live checks pass                                                                                                                                                                                                      | owner                                | Yes              |
| U-29 | P11.10 live anchor from the app with MetaMask, and P12.4 live verification on a fresh profile with a different account                                                                           | Owner action, because it needs your wallet. The task wants a real transaction hash and an explorer link                                                                                                                                                   | owner                                | Yes              |
| U-30 | P14.3 Vercel import, Supabase Site URL and redirect allow-list; then P14.4 preview test and P14.8 scan of the deployed site                                                                      | Owner connects Vercel. Needs U-16 first. I run P14.4 and P14.8 afterwards                                                                                                                                                                                 | owner, then assistant                | Yes              |
| U-31 | P14.6 Final acceptance against `requirements.md`                                                                                                                                                 | The last gate. Depends on P14.5, P14.7, P14.8 and P13.5                                                                                                                                                                                                   | owner                                | Yes              |
| U-32 | `traceability.md` is a snapshot and `tasks.md` says "No task has been started" at the top                                                                                                        | The traceability document must be regenerated after the live results. The task file's status line is out of date                                                                                                                                          | assistant now                        | No               |

Items not in your list that I found: U-04, U-11, U-13, U-20, U-21, U-22, U-29 and U-32. P15.10
and P15.15 sit in the P15.8 to P15.15 range, which you handle yourself.

Count by "blocking release" is in section 5.

## 3. Decisions asked of you at this gate

Each decision says what I recommend and what it costs. None is urgent except D-4 and D-6, which
shape the next steps.

**D-1. SR-02: fix the one-moment "signed in" state on a recovery link.**
Recommended: **yes, make the fix**. `currentSession()` returns a new kind "recovery" when the page
was opened from a recovery link, so the app never enters "signed in" on that page. It comes with a
test using the real SDK harness.
Trade-off: it changes a type that the auth service, the controller and the fake all share, so the
change touches several files. In return, recovery cannot open the local database or start a sync,
which is what R-13.7 AC6 intends. The risk without it is small and brief, so "no" is acceptable.

**D-2. SR-06: add one sentence to the verification result text.**
Recommended: **yes**. The sentence says the answer comes from one RPC server that the app trusts.
Trade-off: it touches `src/core/events/verify.ts` and the wording and "Verified" tests. The
alternative, keeping the statement in `docs/wallet.md` only, leaves most users without it, because
they will not read that file.

**D-3. SR-08: add migration `0007`, which removes default privileges for new tables.**
Recommended: **decide after the live catalog check** (U-08). If it shows `anon` or `authenticated`
default privileges, apply `0007`. If it shows none, skip it.
Trade-off: it is one more migration you must review and apply, and it is a global change in the
`public` schema. It protects future tables from a forgotten `revoke`. Today's 13 tables are
already safe.

**D-4. R-1.6: accept Chromium-only browser testing, or add Firefox and WebKit.**
Recommended: **accept Chromium-only for this gate, and add Firefox and WebKit Playwright projects
for a small smoke subset after live**. The subset: login, import, Explorer, offline reload. Record
a manual pass on Safari and Firefox for the rest.
Trade-off: running all 188 tests on three browsers triples the run time (6.8 minutes now) and some
tests rely on Chromium-only options such as `--host-resolver-rules`, so they need changes. Chromium
only is cheap and leaves the requirement's Firefox and Safari clauses untested, which should be
stated in the release notes if you accept it. Choosing "accept" does not close R-1.6. It records a
known limit.

**D-5. SR-03 and the advisories (U-03, U-04, U-05).**
Recommended: **add the non-blocking `contracts/` audit step to CI, document the `zod` advisory,
and keep accepting the app's `ws` advisory** until `viem` ships a fix.
Trade-off: a CI step adds noise from 16 findings that only affect your machine. A blocking audit
would fail every build until the toolchain updates, so keep it non-blocking.

**D-6. Move to a SHA-1 repository for Vercel (U-16), and when.**
Recommended: **yes, before P14.3, and do it once**. Create the SHA-1 repository, import the
history, then connect Vercel to the new one. State clearly in the old repository's README where
the live one is.
Trade-off: history is kept but commit ids change, push events and pull requests stay on the old
repository, and any link to a commit id will break. Staying on SHA-256 means no Git integration,
so you would deploy by hand with the Vercel CLI, which is slower and easier to get wrong.

**D-7. The eleven "requirement level only" criteria (U-13): how to close them.**
Recommended: **let me look at each now and either add a test that names it, or write the
manual-check note**. Three (R-11.2 AC4, AC5, AC7) are likely covered by the deployment record.
Trade-off: a few hours of work and some small tests. If you skip it, the traceability document
keeps a known weak area into the final review.

**D-8. P18.5 Optional cloud backup.** No decision needed: it was built against the fakes after this
summary was first drafted. Its live checks join step 7 below.

**D-9. Flaky tests (U-18): how to treat them.**
Recommended: **I find the cause and fix it first. Do not turn on Playwright retries.**
Trade-off: retries hide real faults and double the time of a failing run. A flake in a component
test is usually a timing assumption that can be fixed.

**D-10. Order of the live work: P14.3 (Vercel) before or after P16.5 (migrations).**
Recommended: **create the project first (P15.8), then P16.5, then deploy**. The CSP then names
the real project host from the start (U-01) and P13.7 can run on the deployed copy right away.
Trade-off: the deployed site waits a few days. Deploying first gives a public URL earlier, but
the first CSP is the wide `*.supabase.co` one and has to be changed again.

## 4. What happens next (live steps, in order)

1. **You decide section 3**, in particular D-4 and D-6. Before anything live, I do the "assistant
   now" items: U-04, U-11, U-13, U-18, U-20 and U-32, and D-1 and D-2 if you agree.
2. **Move the repository to SHA-1** (U-16), if you agree to D-6.
3. **P15.8, you:** create the Supabase project and configure Auth. Send me the project URL and
   the publishable key only.
4. **P15.9, you:** live auth checks with your own team address. This also tests D-1.
5. **P16.5, you:** review the migrations with the P16.16 checklist and apply them, one at a time.
   I apply nothing without your word. Then run `npm run test:access-control` and share the
   output. Run `supabase/verification/catalog_checks.sql`. This closes SR-12 and informs D-3.
6. **P15.11 to P15.14, you:** Gmail account, App Password, Supabase SMTP and the live email tests.
   Then **P15.15, you:** the SMTP runbook.
7. **Live checks (me, with you for the second profile).** The 128 checks in
   `docs/pending-live-checks.md`, in the order of the file: P16.7 to P16.14, then P17.5 to P17.17, then P18.5.
   I record dates and results, update the capacity table with real shapes (U-14), and tick the
   tasks. Then the stage gates P16.15, P17.10 and P17.19 with you.
8. **P14.3, you:** import the repository into Vercel, set the four environment values, narrow the
   CSP host (U-01), and set the Supabase Site URL and redirect list.
9. **P14.4 and P14.8, me:** the preview test and the scan of the deployed site.
10. **P13.7, you and me:** private-data protection on the deployed setup. Results go in
    `docs/security-review.md`. Any failure blocks release.
11. **P11.10 and P12.4, you:** anchor a record from the app with MetaMask, then verify it on a
    fresh profile with a different account.
12. **P14.7, you:** supply the administrator contact (U-15) and run the account-removal
    procedure once on a throwaway account.
13. **I regenerate `docs/traceability.md`**, update the open items on this page, and bring P14.6
    (final acceptance) to you.

## 5. Check results for this document

Recorded when this page was written.

| Command                  | Result                                                                   |
| ------------------------ | ------------------------------------------------------------------------ |
| `npm run format:check`   | passes ("All matched files use Prettier code style")                     |
| `npm run check:security` | passes (boundaries, secret scan of 781 files, migration lint of 6 files) |

Unresolved items by "blocking release": 32 items, 15 blocking (Yes) and 17 not blocking (No).
