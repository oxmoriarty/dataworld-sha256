# CSV parsing and file guards (P3.3)

Code: `src/adapters/csv/`. The protected Import view (`src/app/protected/Import.tsx`, a lazy chunk)
imports `parseCsvFile` from `src/adapters/csv/parseInWorker`. The worker and Papa Parse chunks
therefore load only after an authenticated user opens `/app/import`, and stay out of the public
entry and the shell precache (verified by `npm run check:chunks`).

## Limits (design 5.10)

The same for every user. They protect the browser; they are not per-user quotas.

| Limit      | Value  | Where                              |
| ---------- | ------ | ---------------------------------- |
| File size  | 10 MB  | `guardFile`, before any read       |
| Data rows  | 50,000 | `parseCsvText`, header not counted |
| Columns    | 200    | `parseCsvText`, any record         |
| Cell chars | 1,000  | validation engine (`core/ingest`)  |

Parsing aborts as soon as a limit is exceeded. Messages state the reason and the number.

## File guards

`guardFile(file)` returns `{ ok: true }` or `{ ok: false, code, message }` with code
`file_too_large`, `file_empty` or `not_text`. Size is checked first. Content is then checked on the
first 64 KB: no NUL bytes, no UTF-16 byte order mark, valid UTF-8 (a multibyte character cut at the
end of the slice is not an error) and fewer than 2% control characters. A binary file named `.csv`
is rejected. The worker decodes the whole file with fatal UTF-8 decoding, so invalid bytes after
the first 64 KB are also rejected, with the same `not_text` code as the guard. The control
character limit is exact: 2% is accepted, anything above is rejected (pinned by a test).

## Parsing

`parseCsvText(text, { delimiter, header })` uses Papa Parse only to tokenize: delimiter is explicit
(`,` default, `;`, tab, `|`), no type guessing (`007` stays a string), no header mode. A leading
BOM is removed.

**Line endings.** Papa uses one record separator per file, so the adapter decides it from the line
endings outside quoted fields. One style (CRLF, LF or CR) is passed to Papa as is. A file that mixes
styles in any combination is rewritten so every record separator is LF; this never changes line
endings inside quoted cells. A quoted cell therefore has the same content (`x\r\ny` stays `x\r\ny`)
in a pure-CRLF file and in a mixed file. Both cases are pinned by unit tests.

- **Row numbers.** `row` is the 1-based record number in the file, as the validation engine
  expects: with a header the first data row is 2, without it 1. Records that are blank (all cells
  empty) are skipped but still counted, so numbers stay aligned with the file. A quoted multiline
  field is one record.
- **Headers.** With the header toggle off, columns are named `column_1`..`column_N`. Blank headers
  become `column_N`, repeated headers become `name (2)`, `name (3)`. Nothing is dropped, and each
  rename is listed in `headerNotes`. Headers are plain data, so `__proto__` is safe.
- **Ragged rows** are kept as they are; the validation engine reports `column_count_mismatch`.
- **Quote errors** (unclosed or misplaced quotes) are returned in `errors` with the record number
  and a fixed message that never echoes file content. Parsing never throws.
- **Failures** are `{ ok: false, code, message }` with `empty`, `too_many_rows`,
  `too_many_columns` or `parse_failed`.

## Worker decision

`parseCsvFile(file, options)` runs `guardFile` on the main thread, then posts the `File` to a
module worker (`new Worker(new URL('./csv.worker.ts', import.meta.url), { type: 'module' })`). The
worker reads and decodes the file, so the text never exists on the main thread. Papa Parse's own
`worker: true` option was not used: it needs a script URL for the whole library and does not fit
Vite's bundling, while a module worker is bundled by Vite 8 with no configuration. Worker errors,
unreadable replies, start failures and a worker that does not answer within 60 s become a
`worker_failed` result, and the worker is always terminated. There is no abort signal yet; add one
when P3.5 needs a cancel button.

Build result: `npm run build` emits `csv.worker-*.js` and loads it only from the lazy `Import-*.js`
protected chunk (the Import view imports the adapter). The public entry and the shell precache do
not reference it. The e2e build also emits it (the test hook imports the adapter).
`check:chunks`, `scan:dist` and `check:boundaries` pass.

## Responsiveness (R-2.2 AC4)

`e2e/csv-worker.spec.ts` runs against the e2e build in Chromium. A generated 50,000-row file
(3.18 MB, quoted fields) is parsed through the real worker while the page records long tasks
(`PerformanceObserver`), timer lateness (10 ms `setInterval`) and animation frames.

What the test proves: the hook counts the Workers the adapter constructs, and Playwright's
`worker` event must report exactly one `csv.worker` script. If `parseInWorker` parsed on the main
thread, no Worker would exist and the test fails (checked by temporarily doing exactly that: it
failed with `workersCreated` 0). The row count must be 50,000.

What the timing bounds do not prove: they fail at 1,000 ms for the largest timer gap or longest
task, which is about ten times the whole parse, so they only catch a gross stall. They cannot tell
worker from main thread. The bound is generous so a slow CI runner does not make it flaky. For
reference, the same parse on the main thread blocks it for roughly 50 to 100 ms. Measured on the
development sandbox:

| Metric                      | Result        |
| --------------------------- | ------------- |
| Rows parsed                 | 50,000        |
| Parse time (file to result) | 103 to 114 ms |
| Largest timer gap on main   | 13 to 17 ms   |
| Long tasks (over 50 ms)     | 0             |

The test hook is `window.__DW_E2E_CSV__` from `src/testing/e2e/csvHook.ts`, which production
code cannot reach (`check:boundaries`) and `scan:dist` rejects.

## Import UI (P3.5)

- `ImportFlow` takes a `parseFile` seam. Tests inject a fake because jsdom has no Worker.
- Mapping suggestions come from `src/core/ingest/suggest.ts` and are applied only on request.
- Confirm goes through `src/services/importer/commitImport.ts` into the `WorldRepository` from the
  protected stores bundle. That repository is in-memory, non-persistent and per signed-in user.
- "Keep original CSV" is shown unchecked and disabled until P16.11.

## Load sample (P3.6)

- The Import page has a "Load sample (synthetic data)" button (`SampleLoader`). It calls
  `src/services/importer/loadSample.ts`, which fetches `<BASE_URL>samples/entities.csv` and
  `relationships.csv` on demand, parses them with the same `parseFile` as user files, applies the
  header suggestions with `data_label` kept as an attribute column, validates, and stores the
  world with `commitImport`. No entity is built by hand.
- The world has `isSynthetic: true`, the name "Synthetic demo data: smartphone supply chain" and
  `sourceLabel: 'Sample'` (`SAMPLE_SOURCE_LABEL`). The model has no location field, so
  `sourceLabel` is how the sample is recognised (for the P3.7 badge).
- Delivery decision: a Vite plugin copies only the two CSVs to `samples/` instead of importing
  them with `?url`. Hashed asset URLs would not match the service worker's `samples/*.csv` rule and
  would be emitted under `assets/`. The files are public by design (D5) and hold no user data.

## Export CSV (P3.6)

- "Export CSV" (after a world is created or the sample is loaded) downloads two files,
  `<name>-entities.csv` and `<name>-relationships.csv`. It is a CSV export, not a backup.
  Logic: `src/core/export/exportCsv.ts` (pure); download: `ExportCsvButton` and `downloadFile.ts`.
- Columns: `id,type,name,description` then one column per attribute key (sample `data_label`
  included), and `source id,destination id,relationship type,relationship id` then attribute
  columns. `type` is the type label. Relationship keys are written as relationship ids.
- Deterministic: World order, attribute columns in code-unit order, CRLF row endings, RFC 4180
  quoting (comma, double quote, CR, LF), no timestamps. Header suggestions map every core column.
- Formula guard (R-2.8 AC1): a cell starting with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`.
- Reversible round trip (R-2.8 AC2): the exporter also adds a `'` to a cell that is one or more
  quotes followed by a trigger character (`'=x` is written `''=x`). The CSV reader
  (`parseCsvText`, headers and cells) removes exactly one leading quote from a cell of that shape
  (`/^'+[=+\-@\t\r]/`). Every other cell is untouched. So re-importing an export rebuilds the same
  entities, relationships and attributes. Changed import behaviour: a user file whose cell is
  `'=x`, `'-5` or `'@name` is now read as `=x`, `-5`, `@name`.
- Not in the files: world id, name, source label, flow types, creation time, revision. A row
  missing an attribute that other rows have is written with an empty value. An attribute key equal
  to a core header (for example `id`) is renamed by the reader's duplicate-header rule and cannot
  round-trip.
- Tests: `src/adapters/csv/exportRoundTrip.test.ts` (fast-check export, read, map, validate,
  build equals the original).
