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

## Explorer with a scenario applied (P7.8, R-4.10)

Command: `npm run bench:explorer` (`e2e/explorer-scale.spec.ts`), run after the viewport compositor
fix in commit `2872c5a` (`will-change: transform` on `.react-flow__viewport` while a scenario is
active). These are browser results. The Node results are in the sections above and in the next
section; the two are not comparable. Methods for the 500 and 2,000 node plain Explorer runs are in
[explorer-performance.md](explorer-performance.md).

Assessment is against R-4.10 only. AC2 asks for at least 30 fps pan and zoom at 500 nodes on a mid-range
laptop. **That laptop condition is unverified**: every number here comes from a server CPU in
headless Chromium. No other threshold is applied, and none is invented for 2,000 nodes.

Environment: Intel Xeon Platinum 8488C, 8 vCPU, Linux container; headless Chromium 159.0.8154.6
(Playwright 1.65.2); `npm run build:e2e` build; Playwright default viewport 1280 x 720; Node v22.23.4.

Fixtures and scenarios (seeds `0x5eed0500` and `0x5eed2000`; 50 tier-0 sources disrupted together,
flow types `supplies` and `ships_to`):

| Fixture                      | Disrupted | Affected | Retains | Affected relationships | Compute ms |
| ---------------------------- | --------- | -------- | ------- | ---------------------- | ---------- |
| 500 nodes, 1,500 relations   | 50        | 445      | 0       | 1,383                  | 8.1        |
| 2,000 nodes, 6,000 relations | 50        | 1,405    | 1,348   | 3,610                  | 27.6       |

Method: the page creates the fixture world and applies the scenario; the test waits for the first
styled node and checks that the disrupted, affected, retains and affected relationship sets on the
canvas equal the computed result. It then does one warm-up pan and zoom, followed by 3 recorded pans
(60 mouse moves) and 3 recorded zooms (25 wheel steps in, 25 out). Frames are counted with
`requestAnimationFrame`. Selection is 9 to 12 clicks on disrupted, affected and other nodes, timed
from click to the next frame with the inspector scenario section showing the expected role. The
Original / Simulated toggle is timed 5 times each way, until `data-scenario-active` changes and the
next frame is painted.

### 500 nodes, scenario applied (Chromium)

| Measure                   | Result                                                    |
| ------------------------- | --------------------------------------------------------- |
| Open to first styled node | 6.9 s                                                     |
| Pan, 3 recorded runs      | 52.2, 60, 60 fps (first run p95 gap 33.4 ms, max 83.3 ms) |
| Zoom, 3 recorded runs     | 60, 60, 60 fps (max gap 16.8 ms)                          |
| Selection with inspector  | median 216 ms, max 325.8 ms (6 samples)                   |
| Toggle to Original        | median 178.9 ms, max 185.1 ms                             |
| Toggle to Simulated       | median 220.2 ms, max 295.3 ms                             |

The first recorded pan is the first pan after a warm-up pan and zoom. It is above 30 fps. Before the
fix the first pan ran at 21.0 to 22.9 fps (see explorer-performance.md). The 500-node test asserts
30 fps on all six runs and passed. Without the scenario, the same run measured selection at 158.2 ms
median and 60 fps pan and zoom.

### 2,000 nodes, scenario applied (Chromium)

| Measure                   | Result                                                                     |
| ------------------------- | -------------------------------------------------------------------------- |
| Open to first styled node | 144.2 s                                                                    |
| Pan, 3 recorded runs      | **12.7, 15.9, 59 fps** (first run p95 gap 283.3 ms, max 533.3 ms)          |
| Zoom, 3 recorded runs     | rAF count 59.6, 59.7, 59.6 fps, but each run took 117 to 120 s (see below) |
| Selection with inspector  | median 1,180.6 ms, max 1,321.7 ms (9 samples)                              |
| Toggle to Original        | median 536.3 ms, max 566 ms                                                |
| Toggle to Simulated       | median 531.3 ms, max 549.6 ms                                              |

Findings, reported as measured:

- **First pan at 2,000 nodes is below 30 fps** (12.7 fps, then 15.9 fps). It reaches 59 fps only on
  the third recorded pan. R-4.10 sets no pan target at 2,000 nodes (AC2 is for 500), so this is
  not a requirement failure, but it is a first-run result that is well below the 30 fps used at 500
  nodes. The warm third pan does not offset it. An ad hoc run without the warm-up gesture, using the
  same open path and not committed, gave 9.3, 10.7 and 33.1 fps for the first three pans.
- **Zoom is not smooth.** Each of the 50 wheel steps took about 2.4 s to be accepted by the page, so
  a zoom run took 117 to 120 s. The 59.6 fps figure counts frames while the page was waiting between
  wheel events and says nothing about zoom smoothness. Without a scenario, the same gesture at 2,000
  nodes takes under 2 s. The cause was not diagnosed. Removing `will-change: transform` in the
  page did not change per-step cost in a short check (about 0.4 to 0.9 s per step either way), so the
  compositor fix does not appear to be the cause.
- **Selection and toggle are slower than at 500 nodes.** Selection median is 1.18 s, against 427.6 ms
  for the plain 2,000 node run in the same session, and the toggle is about 0.53 s.
- **Open time** is 144 s with the scenario (156.5 s for the plain 2,000 node run in the same session),
  dominated by dagre layout on the main thread, as described in explorer-performance.md.
- At the moment nodes were counted the viewport showed only 4 nodes and 714 edges, so the pan and
  zoom numbers do not describe a view with all 2,000 nodes drawn.

First run and later runs: the numbers above are from one execution of each test. The first
`npm run bench:explorer` run in this session completed the 500 node tests and the plain 2,000 node test, but the
2,000 node scenario test **failed**: it hit the 900 s test timeout inside the warm-up/recorded zoom
(`mouse.wheel`), because the zoom runs alone take about 2 minutes each. The table above comes from a
second run of that one test with the timeout raised to 1,700 s in a temporary copy of the spec,
which is not committed. The committed spec still has the 900 s limit, so it does not complete at
2,000 nodes with a scenario in its current form. This result does not show that the first run
passes. The one-off diagnostic run (not committed) gave 9.3, 10.7 and 33.1 fps for its first three pans.

Not covered: a mid-range laptop, headed Chromium, other browsers, other scenario shapes.

## Graph algorithm benchmarks, rerun (P7.8)

`npm run bench:graph` and `npm run bench:graph:browser` were rerun on the same machine as above.
Single runs; Node and Chromium are separate. All limits held.

| Operation (5,000 / 15,000 fixture) | Node median ms | Node p95 ms | Node max ms | Chromium median ms | Chromium p95 ms | Chromium max ms |
| ---------------------------------- | -------------- | ----------- | ----------- | ------------------ | --------------- | --------------- |
| `bfs`, 50 sources                  | 1.84           | 2.31        | 3.04        | 1.5                | 2.2             | 2.3             |
| `propagate`                        | 6.78           | 8.17        | 8.37        | 5.2                | 5.8             | 5.9             |
| `computeScenarioResult`            | 69.30          | 83.77       | 83.87       | 41.4               | 44.5            | 45.9            |

Limits: Node 200 ms and Chromium 500 ms on median and maximum. Chromium values are rounded to 0.1 ms.
Node `bfs` medians on the smaller fixtures were 0.54 ms (500 nodes) and 0.85 ms (2,000 nodes).

## What is not covered

- **R-4.10 rendering.** Frame rate and interaction latency in the Explorer are in
  [explorer-performance.md](explorer-performance.md) (plain Explorer) and in the section above
  (scenario applied). The mid-range laptop condition of R-4.10 AC2 is unverified.
- **UI cost.** The BFS and `propagate` numbers cover reusable traversal and `computeScenarioResult`
  has its own section above. Rendering the Scenario Lab result lists (capped at 100 rows per
  list) is not measured here.
- **CI.** Benchmarks are run explicitly. The browser spec is in the default `test:e2e` run. No
  workflow file was changed.
