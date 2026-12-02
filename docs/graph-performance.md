# Graph fixtures and performance (P4.3)

Requirements: R-3.3 AC3 and R-6.8 (multi-source BFS under 200 ms in Node and 500 ms in the browser
on 5,000 nodes and 15,000 relationships), R-4.10 (fixtures only).

## Fixtures

Code: `src/testing/graph-fixtures/generateGraph.ts`. Nothing is written to disk and no CSV or JSON
fixture is committed. The generator lives under `src/testing`, which the production entry cannot
reach (`npm run check:boundaries`). Every fixture entity carries the description
`dataworld-graph-fixture`; `npm run scan:dist` fails if that string, `__DW_E2E_` or a
`src/testing/` path appears in `dist/`. Public assets (`public/`) contain no fixture data.

| Fixture            | Nodes | Relationships | Seed (hex)   | Seed (decimal) |
| ------------------ | ----- | ------------- | ------------ | -------------- |
| Interactive target | 500   | 1,500         | `0x5eed0500` | 1592591616     |
| Rendering target   | 2,000 | 6,000         | `0x5eed2000` | 1592598528     |
| Large algorithm    | 5,000 | 15,000        | `0x5eed5000` | 1592610816     |

The PRNG is mulberry32, so output is identical on every engine. A test pins determinism (same seed
gives equal output, another seed differs).

Shape: a layered supply chain with 6 tiers (10, 20, 30, 20, 12 and 8 percent of connected
entities), a `supplies` backbone so every entity outside tier 0 has a supplier in the previous
tier, preferential attachment for the remaining relationships (hubs), 20% cross-tier skips, 0.5%
back-edges that create cycles, and about 1% entities set aside as isolated. Relationship types:
`supplies` (70%), `ships_to` (20%), both flow types, and `audits` (10%, not flow). Keys are unique,
(source, destination, type) is unique and there are no self-loops.

Measured characteristics (from `generateGraph.test.ts` and a one-off script):

| Fixture     | supplies | ships_to | audits | Isolated entities | Max out / in degree | Cycle found | Reached by the 50 benchmark sources | Max depth |
| ----------- | -------- | -------- | ------ | ----------------- | ------------------- | ----------- | ----------------------------------- | --------- |
| Interactive | 1,173    | 210      | 117    | 10                | 31 / 16             | 5 entities  | 495 of 500                          | 4         |
| Rendering   | 4,691    | 873      | 436    | 43                | 40 / 18             | 15 entities | 1,455 of 2,000                      | 7         |
| Large       | 11,951   | 2,046    | 1,003  | 93                | 53 / 18             | 26 entities | 2,810 of 5,000                      | 11        |

(Cycle length is the cycle `findCycle` returns, not the shortest.) Isolated counts include tier 0
entities that were never picked as a supplier.

The benchmark input is 50 tier-0 entities spread evenly (`benchmarkSources`), traversing the flow
types `supplies` and `ships_to`.

## Node benchmark

Command: `npm run bench:graph` (Vitest with `vitest.bench.config.ts`, file
`src/testing/graph-fixtures/graph.bench.ts`). It is not part of `npm test`.

Method: build the index once; for each operation run 5 warm-up calls, then 30 timed calls with
`performance.now()`; report median, p95 and max. Before timing, BFS depths are compared with an
independent plain-queue implementation (`reference.ts`). The test fails if the median or the
maximum of multi-source BFS on the large fixture reaches 200 ms. Other operations are
checked against the same 200 ms limit on their median. No optimisation was applied to the
algorithms for this task.

Environment: Node v22.23.4, Intel Xeon Platinum 8488C, 8 vCPU, 31 GB RAM, Linux container. Numbers
below are from one run; three repeated runs of the large BFS gave medians of 1.73, 1.74 and
2.34 ms.

| Operation (large fixture)            | Median ms | p95 ms | Max ms |
| ------------------------------------ | --------- | ------ | ------ |
| `bfs`, interactive (500 / 1,500)     | 0.40      | 0.73   | 1.31   |
| `bfs`, rendering (2,000 / 6,000)     | 0.76      | 0.94   | 1.14   |
| `bfs`, large (5,000 / 15,000)        | 1.80      | 2.39   | 4.03   |
| `disruptionReach`                    | 5.16      | 5.79   | 6.05   |
| `shortestPath` (tier 0 to tier 5)    | 0.35      | 0.73   | 0.76   |
| `weakComponents`                     | 8.77      | 9.20   | 10.21  |
| `findCycle`                          | 0.09      | 0.12   | 0.13   |
| `topologicalLayers`                  | 1.47      | 1.85   | 2.51   |
| `degreeStats`                        | 0.32      | 0.38   | 0.95   |
| `subgraphByRelationshipTypes` (flow) | 5.82      | 8.92   | 8.95   |

Result: multi-source BFS on the large fixture is about 100 times under the 200 ms limit. `findCycle`
stops at the first cycle, so its number is a best case, not a full-graph scan of an acyclic graph.
The P4.2 note that adjacency is sorted per visit (above strict O(V + E)) did not matter at this size.

## Browser benchmark

Command: `npm run bench:graph:browser` (`e2e/graph-bench.spec.ts`; it also runs in `npm run
test:e2e`). The spec loads the e2e build (`dist-e2e`, entry `src/testing/e2e/main.tsx`), waits for
the `__DW_E2E_GRAPH__` hook (`src/testing/e2e/graphBenchHook.ts`) and calls it once. Inside the page
the hook generates the large fixture, builds the index and checks BFS against the reference, then
does 5 warm-up runs and 30 timed runs. Only the BFS call is inside the timer, so page load, app
startup and fixture generation are excluded. The test fails if median or maximum reaches 500 ms.
Traversal runs on the main thread; it is not moved to a worker.

Conditions: headless Chromium 159.0.8154.6 (Playwright 1.65.2), same Xeon 8 vCPU Linux container as
above, e2e production-mode Vite build. Chromium rounds `performance.now()` to 0.1 ms in this
configuration, so values below 1 ms are coarse.

| Operation (large fixture) | Median ms | p95 ms | Max ms |
| ------------------------- | --------- | ------ | ------ |
| `bfs`, 50 sources         | 1.20      | 1.70   | 2.30   |

This is one machine and one browser. A Node result does not prove browser performance, and this
browser result does not cover slower phones, other engines or a busy page. Re-measure on target
hardware before relying on it.

## Full propagation benchmark (P7.1)

`propagate` (`src/core/simulation/propagate.ts`) returns affected entities, hops, one shortest path
per affected entity, and affected relationships in one call. It runs one flow-filtered BFS and
rebuilds each path from parent pointers, so it costs more than `bfs` alone.

Method: same large fixture (5,000 entities, 15,000 relationships, 50 tier-0 sources, flow types
`supplies` and `ships_to`), same timing as above (5 warm-up, 30 timed runs, median, p95, max). The
timed call is the complete `propagate`, with all four outputs built. Before timing, the result is
checked against the independent reference (`reference.ts`): affected count, hop count and path
length per entity, path start in the source set, and the affected relationship list. Limits: Node
200 ms (median and max), browser 500 ms (median and max). Run `npm run bench:graph` and, after
`npm run build:e2e` has finished, `npm run bench:graph:browser`.

Environment: Node v22.23.4, Intel Xeon Platinum 8488C, 8 vCPU, Linux container; headless Chromium
159.0.8154.6 (Playwright 1.65.2). One run each, so treat them as single measurements.

| Environment | Median ms | p95 ms | Max ms | Limit ms |
| ----------- | --------- | ------ | ------ | -------- |
| Node        | 6.30      | 7.59   | 7.81   | 200      |
| Chromium    | 5.20      | 5.80   | 5.90   | 500      |

The result affects 2,760 entities (2,810 reached including the 50 sources). Browser values are
rounded by Chromium to 0.1 ms. This covers only the traversal-based propagation; scenario
handling, alternative suppliers and UI cost are measured elsewhere.

## Full scenario result benchmark (P7.5)

`computeScenarioResult` (`src/core/simulation/compare.ts`) is what the Scenario Lab runs: `propagate`,
`findAlternatives` (retained upstream paths and substitute candidates) and `compareScenario`
(changed entities, source reachability and weak component counts before and after) in one call.

Method: same large fixture (5,000 entities, 15,000 relationships, seed `0x5eed5000`, 50 tier-0
sources disrupted together, flow types `supplies` and `ships_to`), same timing (5 warm-up, 30 timed
runs, median, p95, max). The index is built before timing. Before timing, the affected count, the
per-entity hop count (browser only), the changed-entity count and the retained-path map size are
checked against the independent reference. Limits: Node 200 ms (median and max), browser 500 ms
(median and max). Run `npm run bench:graph` and, after `npm run build:e2e` has finished,
`npm run bench:graph:browser`.

Environment: Node v22.23.4, Intel Xeon Platinum 8488C, 8 vCPU, Linux container; headless Chromium
159.0.8154.6 (Playwright 1.65.2). One run each.

| Environment | Median ms | p95 ms | Max ms | Limit ms |
| ----------- | --------- | ------ | ------ | -------- |
| Node        | 72.61     | 90.82  | 93.69  | 200      |
| Chromium    | 42.00     | 46.10  | 46.10  | 500      |

The scenario affects 2,760 entities (2,810 reached including the 50 sources), which is a large
scenario. A single-entity scenario touches far fewer. The Node result uses about 36% of its limit,
so this is the benchmark with the least headroom. The cost is mostly the compare step (two source
reachability passes and two weak-component passes over a rebuilt flow subgraph). The Scenario Lab
runs it on the main thread. No optimisation was applied.

## What is not covered

- **R-4.10 rendering.** The 500 / 1,500 and 2,000 / 6,000 fixtures exist and are tested. Frame
  rate and interaction latency in the Explorer are measured in P5.8 and recorded in
  [explorer-performance.md](explorer-performance.md), not here.
- **UI cost.** The BFS and `propagate` numbers cover reusable traversal and `computeScenarioResult`
  has its own section above. Rendering the Scenario Lab result lists (capped at 100 rows per
  list) is not measured here.
- **CI.** Benchmarks are run explicitly. The browser spec is in the default `test:e2e` run. No
  workflow file was changed.
