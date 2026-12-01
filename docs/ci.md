# Continuous integration

The workflow is `.github/workflows/ci.yml`. It runs on every push to `main` and on every pull
request that targets `main`. It never uses `pull_request_target`, has read-only repository
permissions (`contents: read`), uses no secrets, and cancels an older run of the same ref when a
newer one starts.

It has one job on `ubuntu-latest` (15 minute timeout). Node.js comes from `.nvmrc`, and npm
downloads are cached.

## Steps

| Step                  | Command                                       | Effect on the job                     |
| --------------------- | --------------------------------------------- | ------------------------------------- |
| Install dependencies  | `npm ci`                                      | Blocks                                |
| Typecheck             | `npm run typecheck`                           | Blocks                                |
| Lint                  | `npm run lint`                                | Blocks                                |
| Unit tests            | `npm test`                                    | Blocks                                |
| Dependency boundaries | `npm run check:boundaries`                    | Blocks                                |
| Secret scan           | `npm run check:secrets`                       | Blocks                                |
| Production build      | `npm run build`                               | Blocks                                |
| Public asset scan     | `npm run scan:dist`                           | Blocks                                |
| Install Playwright    | `npx playwright install --with-deps chromium` | Blocks                                |
| Offline shell e2e     | `npm run test:e2e`                            | Blocks                                |
| Upload test results   | artifact `playwright-test-results`            | Only when a step failed               |
| npm audit             | `npm audit`                                   | Informational, never fails the job    |
| Upload audit report   | artifact `npm-audit-report`                   | Runs even when an earlier step failed |

The production build and public asset scan run before the browser install. The scan inspects
`dist/` and fails the job when a public asset is not allowed. The e2e step builds the production app itself (Playwright global setup runs `npm run build`) and
serves it from a local static server. No secrets or external backends are used.

Each check is its own step, so the failing step name tells you which check failed. A failing
required step fails the job. The audit and upload steps run even then (`if: always()`).

## npm audit report

The audit step writes `npm-audit.json` and `npm-audit.txt` (full text with dependency paths).
When `npm audit` exits non-zero, the step records the exit codes in its log and the job summary
and emits a `::warning::` annotation. It then exits 0.

To download the report:

1. Open the **Actions** tab and select the workflow run.
2. Scroll to the **Artifacts** section at the bottom of the run summary.
3. Download `npm-audit-report` (kept for 30 days).

## Known limitations

- The audit is non-blocking. Findings show up as a warning, and nobody is forced to act on them.
- Running the checks locally is not the same as a GitHub run. Local runs do not exercise the
  workflow file itself.
- Actions are pinned to full commit SHAs (version in the trailing comment). They are not updated
  automatically and must be bumped by hand.
- `npm test` already runs the repository boundary test (`scripts/boundaries.repo.test.ts`). The
  separate `check:boundaries` step runs the CLI on the real import graph and gives a clearer log.
- `npm run format:check` and `npm run check:migrations` are not part of the
  required CI list. Add them to the workflow if they should block merges.
- The workflow has not been configured as a required status check in repository settings.
