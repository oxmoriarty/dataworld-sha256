# Error handling and logging

Rules for R-19.2 AC3 (logs hold no tokens, passwords, SMTP credentials, salts, canonical
payloads or full emails), R-9.3 AC5 (no raw stack traces or provider objects) and R-2.4 AC2 (a
malformed file never throws an unhandled exception).

## Rules

1. Every failure the UI can show is a typed error with a fixed message (`AppError`,
   `AuthFailure`, `WalletError`, `ChainError`, CSV `ParseResult`/`GuardResult`). The message is
   written in code. It is never copied from a thrown value, a server response or a library.
2. A thrown value that is not classified stays a throw (`tryCatch` rethrows). It reaches an error
   boundary or the global handlers. It is never turned into text.
3. Nothing in `src` reads `.stack` or `componentStack`.
4. Nothing in `src` calls `console` except `src/adapters/log/logger.ts`. The logger takes a
   scope, a short code, optionally a caught value (reduced to its name) and primitive facts, and
   redacts them (`src/core/log/redact.ts`).

## Error boundaries

| Level | Where                                                                     | Shows                                                                      |
| ----- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| App   | `src/App.tsx`, around every provider                                      | Full-page panel: "Something went wrong", Try again, Reload, Home link      |
| View  | `ProtectedBoundary` in `src/app/AuthGate.tsx`, around each protected view | Same panel inside the shell. Cleared when the path changes or on Try again |

`ErrorFallback` receives no error value, so no message, stack or component stack can be
rendered. It uses plain markup, with no router, session or store. The same panel covers a lazy
chunk that fails to load. The boundary logs `ui render_failed_<level>` with the error name only.

`src/app/bootstrap.tsx` sets the React root hooks so React's default console output (raw error
and component stack) does not appear: uncaught and recoverable errors go to the logger by name,
and `onCaughtError` is silent because the boundary has already logged. `globalErrorLogging.ts`
logs `error` and `unhandledrejection` events by name. It does not call `preventDefault`, so the
browser's own developer-console report of an uncaught error still appears. That report is not
application logging and is not shown to the user.

## Log redaction

- Context keys that look sensitive (token, password, pass, pwd, passwd, secret, salt, payload,
  canonical, email, authorization, authHeader, cookie, session, jwt, key, apiKey, privateKey,
  refresh, refreshToken, rpc, url, seed, mnemonic, signature, body, otp and similar) log as
  `[redacted]` whatever the value.
- String values are scrubbed of URLs (including RPC URLs with credentials), JWTs, bearer and
  basic authorization headers, emails, long hex (keys, hashes) and long token-like runs. Short
  secrets in free text are scrubbed too: `password=...`, `pwd=...`, `secret=...`, `api_key=...`,
  `Authorization: Basic ...`, `sb_secret_...`, `sb_publishable_...` (public, scrubbed anyway) and
  key-looking path segments in URLs. Control characters are removed, and the result is cut to
  120 characters.
- Objects, arrays and functions are never serialized. They log as `[object]`.
- A caught value logs as its `name` only if the name looks like an identifier.
  Messages are dropped because viem, supabase-js and PostgREST messages echo URLs, request
  bodies and row values.

## Enforcement

`scripts/error-handling.repo.test.ts` parses every non-test file under `src` (test, bench and
`src/testing` files excluded) and fails on:

- any `console` reference (including `window.console` and `globalThis.console`) outside the allow-list (`src/adapters/log/logger.ts`; add a file only
  with a line in this document);
- any `.stack` or `componentStack` read;
- JSX that renders a `catch` variable, its `.message`/`.cause`, `String(e)` or a template
  containing it;
- any read of `.message`, `.stack` or `.cause` of a `catch` variable inside its own block.

Redaction is covered by `src/core/log/redact.test.ts` and `src/adapters/log/logger.test.ts`.
The boundary is covered by `src/app/ErrorBoundary.test.tsx`.

## Audit: error kind, user message, where handled

### `AppError` (`src/core/result/errors.ts`)

| Kind                | Fixed message                            | Produced by                                                             | Shown by                                                                                                                       |
| ------------------- | ---------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `not_found`         | The requested item was not found.        | local and cloud repositories                                            | `useSelectedWorld` drops the stale world id; other callers fall through to their own fixed text                                |
| `validation`        | The submitted data is not valid.         | repositories, cloud row mappers (`mapped`)                              | `WorldManager` maps to "Enter a name of 1 to 120 characters."; `ImportFlow` shows `.message`. `issues[].issue` is not rendered |
| `conflict`          | The change conflicts with existing data. | repositories (revision mismatch, duplicate)                             | `WorldManager` ("changed since it was loaded"), `ExplorerCanvas` (layout save conflict)                                        |
| `unavailable`       | The service is currently unavailable.    | cloud `appError()` for offline, 5xx, capacity, too large, unknown       | `Account`, `LogoutControls`, `ImportFlow` render `.message`                                                                    |
| `permission_denied` | You do not have permission to do this.   | cloud `appError()` for `auth` class and RLS denial                      | same as `unavailable`                                                                                                          |
| `integrity`         | Stored data failed an integrity check.   | cloud `mapped()` for a row that fails read validation                   | `ExplorerCanvas` ("This world cannot be drawn: ..."), `ImportFlow`. The `id` is kept only if it is a UUID                      |
| `internal`          | An internal error occurred.              | cloud `appError()` for a permanent rejection the mappers should prevent | rendered as `.message` by the same views                                                                                       |

Rendering `.message` of an `AppError` is allowed because every constructor sets it from a
constant (`errors.ts`). No constructor accepts free text.

### Other typed errors

| Type                                   | Messages                                                                           | Source                                                                  | Shown by                                                                                  |
| -------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `AuthFailure` (10 kinds)               | table `MESSAGES` in `src/services/auth/failures.ts`                                | `SupabaseAuthService.toFailure` maps SDK errors by status and code only | Login, Register, VerifyEmail, ForgotPassword, ResetPassword, Account, LogoutControls      |
| `CloudErrorClassification` (8 classes) | no text. Callers map to `AppError`, `AuthFailure` or sync state                    | `classifyCloudError` never copies server text                           | `cloudSupport.appError`, outbox and sync state, `CloudNotices`                            |
| `WalletError` (9 codes)                | table `MESSAGES` in `src/adapters/chain/walletSession.ts`                          | EIP-1193 codes (4001, 4902, -32002, ...)                                | wallet and anchoring UI                                                                   |
| `ChainError` (9 codes)                 | table `MESSAGES` in `src/adapters/chain/errors.ts`                                 | viem errors classified by type, never by text                           | `Verify.tsx` (`anchoringAvailability`), `VerifierPanel`                                   |
| CSV `GuardResult` / `ParseResult`      | fixed sentences in `guards.ts`, `parseCsv.ts`, `csv.worker.ts`, `parseInWorker.ts` | file checks, Papa error type and row number                             | `ImportFlow` slot error, import issue table. Row numbers are the only interpolated values |
| Import `IssueTable` messages           | `src/core/ingest` templates                                                        | validators                                                              | `IssueTable`. Column names from the user's file are interpolated and rendered as text     |
| Importer `err(string)`                 | fixed sentences in `loadSample.ts`                                                 | sample loader                                                           | `SampleLoader`                                                                            |
| Server notices (`CloudNotices`)        | administrator-authored text from the `notices` table                               | Supabase                                                                | rendered as text, never as HTML. It is data the administrator publishes, not an error     |

### Unclassified throws

| Path                                           | Behaviour                                                                                                            |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Render, lifecycle or lazy-load error in a view | View-level boundary panel, logged by name                                                                            |
| Render error above the shell or in a provider  | App-level boundary panel, logged by name                                                                             |
| Event handler or promise that rejects          | `window` `error` and `unhandledrejection` logging by name. The page stays as it was                                  |
| Store listener throws (`state/store.ts`)       | Rethrown to the writer after all listeners ran, so it reaches the caller's boundary or the global handlers           |
| `tryCatch`, `tryCatchAsync`, `mapped`          | Rethrow when the error is not recognized. No text is made from it                                                    |
| Service worker (`src/sw`)                      | Precache failure throws inside the worker, outside the page DOM. Fetch failures answer with a fixed offline response |

## Findings

- No source file renders a caught value, `.stack` or a raw library message. The only direct
  `console` use in `src` was a benchmark helper (`src/testing/graph-fixtures/graph.bench.ts`),
  which is not application code and is excluded from the scan.
- Before this change there was no error boundary, no logging helper, and React's default
  handlers would print the raw error and component stack to the console.
- `src/app/worlds/WorldManager.tsx` wraps the save call in `try/finally` with no `catch`. An
  unexpected throw there is not shown to the user; it ends as an unhandled rejection, which is
  now logged by name. The view stays usable. A `catch` that shows the existing fixed
  "could not be saved" text would be a behaviour change and is left to a follow-up.
- The provenance UI (`src/app/protected/Provenance.tsx` and `provenance/*`) renders only fixed
  messages and is covered by the view-level boundary, which already wraps it.
