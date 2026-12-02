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
fix, scoped to the pane drag (`will-change: transform` on `.react-flow__viewport` only while a
scenario is active and the pane has React Flow's `.dragging` class; the first version in commit
`2872c5a` applied it for the whole time a scenario was active, and the numbers in the 2,000 node
section below were taken with that version except where marked "after the scoped fix"). These are browser results. The Node results are in the sections above and in the next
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
| 500 nodes, 1,500 relations   | 50        | 445      | 0       | 1,383                  | 6.5        |
| 2,000 nodes, 6,000 relations | 50        | 1,405    | 1,348   | 3,610                  | 26.1       |

Method: the page creates the fixture world and applies the scenario; the test waits for the first
styled node and checks that the disrupted, affected, retains and affected relationship sets on the
canvas equal the computed result. It then does one warm-up pan and zoom, followed by 3 recorded pans
(60 mouse moves) and 3 recorded zooms (25 wheel steps in, 25 out; at 2,000 nodes with a scenario 5 in,
5 out, see below). Frames are counted with
`requestAnimationFrame`. Selection is up to 12 clicks, cycling through disrupted, affected, retained and unaffected nodes. A click is skipped when no node in that state is drawn, so the recorded sample count varies (6 at 500 nodes, 9 at 2,000 nodes). It is timed
from click to the next frame with the inspector scenario section showing the expected role. The
Original / Simulated toggle is timed 5 times each way, until `data-scenario-active` changes and the
next frame is painted.

### 500 nodes, scenario applied (Chromium), warm-run results (earlier)

| Measure                   | Result                                                     |
| ------------------------- | ---------------------------------------------------------- |
| Open to first styled node | 6.6 s                                                      |
| Pan, 3 recorded runs      | 52.7, 59.1, 60 fps (first run p95 gap 33.4 ms, max 100 ms) |
| Zoom, 3 recorded runs     | 60, 60, 60 fps (max gap 16.8 ms)                           |
| Selection with inspector  | median 214.7 ms, max 303.3 ms (6 samples)                  |
| Toggle to Original        | median 162.4 ms, max 175.2 ms                              |
| Toggle to Simulated       | median 204.7 ms, max 289.8 ms                              |

The first recorded pan is the first pan after a warm-up pan and zoom. It is a warm-run number and does not describe a cold first pan. The cold first pan is measured in the section "Cold first pan at 500 nodes" below. Before the
fix the first pan ran at 21.0 to 22.9 fps (see explorer-performance.md). The 500-node test asserts
30 fps on all six runs and passed. In the same run without the scenario, selection measured 145.2 ms
median and pan and zoom ran at 60 fps.

### 2,000 nodes, scenario applied (Chromium)

Zoom in this case uses 5 wheel steps in and 5 out per run (recorded as `zoomWheelStepsEachWay` in
`test-results/explorer-scale-scenario-2000.json`), not 25. With 25 each way the committed test did not
finish inside its 900 s timeout (see the zoom diagnosis below). The 2,000 node scenario test now has
its own 1,500 s timeout. All four tests of `npm run bench:explorer` passed in one run (8.0 min).

| Measure                   | Result                                                            |
| ------------------------- | ----------------------------------------------------------------- |
| Open to first styled node | 147.1 s                                                           |
| Pan, 3 recorded runs      | **12.9, 16.3, 58.5 fps** (first run p95 gap 316.6 ms, max 500 ms) |
| Zoom, 3 recorded runs     | 56.6, 57, 57.3 fps (5 steps each way; p95 gap 16.8 ms, max 50 ms) |
| Selection with inspector  | median 1,201.9 ms, max 1,382.2 ms (9 samples)                     |
| Toggle to Original        | median 524.6 ms, max 577.8 ms                                     |
| Toggle to Simulated       | median 535.5 ms, max 577.8 ms                                     |

Findings, reported as measured:

- **First pans at 2,000 nodes are below 30 fps** (12.9 fps, then 16.3 fps). The third recorded pan
  reaches 58.5 fps. R-4.10 sets no pan target at 2,000 nodes (AC2 is for 500), so this is not a
  requirement failure, but it is well below the 30 fps used at 500 nodes.
- **Selection and toggle are slower than at 500 nodes.** Selection median is 1.20 s, against 439.4 ms
  for the plain 2,000 node run in the same run, and the toggle is about 0.53 s.
- **Open time** is 147 s with the scenario (145.7 s for the plain 2,000 node run in the same run),
  dominated by dagre layout on the main thread, as described in explorer-performance.md.
- At the moment nodes were counted the viewport showed only 4 nodes and 714 edges, so the pan and
  zoom numbers do not describe a view with all 2,000 nodes drawn. The plain 2,000 node run held 60 fps
  for pan and zoom (25 wheel steps each way) and 7 fps for a node drag.

#### Zoom diagnosis (2,000 nodes, scenario applied)

Method: a throwaway spec (not committed) opened the same scenario fixture, zoomed in 10 wheel steps
and out 10, timed each `mouse.wheel` call and recorded a CDP trace (`devtools.timeline`, `cc`, `viz`,
`gpu`), summing the duration of complete events per name. Run once with the committed CSS and once
with `will-change: auto !important` injected on `.react-flow__viewport`.

| Case                          | Zoom in, per step | Zoom out, per step | Summed `DisplayItemList::Raster` |
| ----------------------------- | ----------------- | ------------------ | -------------------------------- |
| With `will-change: transform` | 0.2 to 1.0 s      | 13 to 207 s        | 2,476 s (raster worker threads)  |
| Without it                    | 0.6 to 0.8 s      | 0.6 to 0.8 s       | 50 s                             |

Finding: the slow steps are raster work on compositor worker threads (`RasterTask`,
`DisplayItemList::Raster`). Style, layout and main-thread paint were small in both traces (`Paint`
95 ms, `ProxyMain::BeginMainFrame` about 1.5 s in total without the layer). The cost appears when
zooming out, when more of the dashed edges become visible and the promoted layer is re-rasterised at
each new scale. With the layer removed, the same gesture ran at under 1 s per step.

This replaces the earlier statement in this document that removing `will-change` did not change the
per-step cost. That short check did not cover the zoom-out half of the gesture at this depth. The
evidence pointed at the permanent `will-change: transform` (commit `2872c5a`) as the cause of the
slow zoom out with a scenario at 2,000 nodes.

#### After the scoped fix (will-change only while the pane is dragged)

Change: `src/index.css` selector is now
`[data-scenario-active='true'] .react-flow__pane.dragging .react-flow__viewport`. Between drags
`will-change` is `auto`, so wheel zoom no longer runs on a promoted layer. All scenario indicators
and non-colour cues are unchanged. Same environment, `--grep` runs of the two scenario tests.

| Measure (after scoped fix)        | 500 nodes                 | 2,000 nodes                    |
| --------------------------------- | ------------------------- | ------------------------------ |
| Pan, 3 recorded runs              | 52.7, 59.1, 60 fps        | 11.8, 14.5, 58.5 fps           |
| Zoom, 3 recorded runs             | 60, 60, 60 fps (25 steps) | 58.3, 58.7, 58.4 fps (5 steps) |
| Zoom max frame gap                | 16.8 ms                   | 50 ms                          |
| Selection with inspector (median) | 201.7 ms                  | 1,140.6 ms                     |
| Toggle to Original / Simulated    | 172 / 222 ms (median)     | 502 / 506 ms (median)          |

Result: the 500 node first pan stays at 52.7 fps (R-4.10 AC2 asks for 30; the test asserts it on all
six runs and passed). The 2,000 node zoom completes at about 58 fps, with each of the three recorded
zooms taking about 5 s, where the permanent layer gave 13 to 207 s per zoom-out step in the trace. The 2,000 node test took 3.8 min in total, including a 147 s open. The 2,000 node first
pans (11.8 and 14.5 fps) are about the same as with the permanent layer (12.9 and 16.3 fps), so the
scoping costs nothing measurable there. R-4.10 sets no pan target at 2,000 nodes. The earlier 2,000
node figures above (zoom 56.6 to 57.3 fps) were taken with the permanent layer and only at 5 steps.
The zoom trace was not repeated after the fix; the end-to-end test timings are the evidence.

Not covered: a mid-range laptop, headed Chromium, other browsers, other scenario shapes.

## Cold first pan at 500 nodes, scenario applied (P7.8, R-4.10 AC2)

The 52.7 fps first pan above was recorded after a warm-up pan and zoom, so it does not show what a
user sees on the first drag after opening the Explorer. This section measures that first drag.

Test: `e2e/explorer-scale.spec.ts`, "500 nodes with a scenario applied: cold first pan in fresh page
loads, then subsequent pans" (`npm run bench:explorer`). Results are written to
`test-results/explorer-scale-scenario-500-cold-pan.json`.

Method, repeated for 5 fresh loads (a new browser context and page each time):

1. Open the Explorer, create the 500 node fixture and apply the scenario (same fixture and scenario
   as the 500 node row in the table above: seed `0x5eed0500`, 500 nodes, 1,500 relationships,
   50 disrupted, 445 affected, 0 retained, 1,383 affected relationships).
2. Wait until `Showing 500` is displayed, a styled node is visible and `data-scenario-active` is `true`.
3. Wait for network idle, three animation frames and a further 1 s of idle time.
4. Record the very first viewport gesture: the 60 move pan used everywhere else (300 px right, 60
   mouse moves), counting frames with `requestAnimationFrame`. No warm-up pan, zoom, wheel or fit view
   comes before it. The only earlier input is the mouse move to the pan start point, which is part of
   the pan setup. The test checks that the viewport transform changed.
5. In the same page, record 3 further pans separately.

Cold first pan, final code (frames per second; p95 and maximum frame gap in ms):

| Load | Cold first pan fps | p95 gap | Max gap |
| ---- | ------------------ | ------- | ------- |
| 1    | 36.2               | 50.1    | 183.3   |
| 2    | 37.1               | 66.6    | 166.7   |
| 3    | 35.7               | 66.6    | 183.3   |
| 4    | 36.5               | 66.6    | 166.8   |
| 5    | 35.7               | 83.3    | 200     |

All five cold first pans are at or above 30 fps (35.7 to 37.1), which meets R-4.10 AC2 in this
environment. The margin is about 6 fps. An earlier run of the same test on the commit before the final
review fixes (which changed no rendering code) gave 34.9 to 38.4 fps.

Subsequent pans in the same page, final code (fps, per load):

| Load | Pan 2 | Pan 3 | Pan 4 |
| ---- | ----- | ----- | ----- |
| 1    | 33.5  | 56.4  | 60    |
| 2    | 33.0  | 58.5  | 60    |
| 3    | 33.9  | 57.9  | 60    |
| 4    | 33.8  | 59.3  | 60    |
| 5    | 34.2  | 57.1  | 60    |

Reading: the first two pans after load run at about 33 to 37 fps; the third and later pans reach 56
to 60 fps. The warm-run figure of 52.7 fps in the table above therefore reflects the third pan
onward and is not the first-pan experience. Open to first styled node was 7.0 to 7.1 s on all five
loads. Zoom is not part of this test and its warm numbers are above.

Limitations of this benchmark:

- Server CPU (Intel Xeon Platinum 8488C, 8 vCPU), headless Chromium 159.0.8154.6 (Playwright 1.65.2),
  viewport 1280 x 720. The mid-range laptop condition of AC2 is unverified, and the 6 fps margin may
  not hold on slower hardware or a headed browser with a real GPU compositor.
- The pan is scripted: 60 mouse moves issued by Playwright, each awaited, so the gesture lasts about
  3 s and the frame count includes input dispatch latency. A person dragging may behave differently.
- Frames are counted with `requestAnimationFrame` in the page, not from compositor presentation
  times. Five samples are enough to show the range but not a distribution.
- The cold state is reached by a fresh page load and an idle wait. The browser disk and GPU shader
  caches are not cleared between loads.
- The "cold" slowness over the first two drags was not profiled with a trace; the earlier raster
  diagnosis (dashed affected edges re-rasterised when the drag layer is created) is the likely cause
  but is not confirmed for these runs.

## Final benchmark run on the final code (P7.8)

All three benchmark commands were run after the last code change (commit `166cb09`, the last
application change; the benchmark spec and docs commits are the only later changes). Same machine and
browser as above. Single runs.

`npm run bench:explorer` (5 tests passed in 9.8 min):

| Measure                      | 500 nodes, scenario applied        | 2,000 nodes, scenario applied                                             |
| ---------------------------- | ---------------------------------- | ------------------------------------------------------------------------- |
| Open to first styled node    | 7.2 s                              | 158.8 s                                                                   |
| Pan, 3 recorded runs (warm)  | 50.2, 58.3, 60 fps                 | **11.5, 14.1, 58.5 fps**                                                  |
| Zoom, 3 recorded runs        | 60, 60, 60 fps (25 steps each way) | 58.4, 58, 58.7 fps (5 steps each way)                                     |
| Selection with inspector     | median 186.9 ms, max 279.2 ms (6)  | median 1,176.3 ms, max 1,341.8 ms (9)                                     |
| Toggle to Original/Simulated | median 167.2 / 211.7 ms            | median 526.2 / 535 ms                                                     |
| Scenario compute             | 7.3 ms                             | 30 ms (50 disrupted, 1,405 affected, 1,348 retained, 3,610 relationships) |

Plain Explorer (no scenario) in the same run: 500 nodes opened in 6.9 s, pan and zoom 60 fps,
selection median 157.6 ms, node drag 16.5 fps. 2,000 nodes opened in 154.8 s, pan and zoom 60 fps,
selection median 474.8 ms, node drag 6.9 fps.

The 500 node warm pan row here (50.2, 58.3, 60 fps) is a different run from the 52.7, 59.1, 60 fps
recorded earlier; both follow a warm-up pan and zoom. The cold first pan is in the section above.

`npm run bench:graph` (Node, 7 tests passed): `bfs` median 0.58 ms (500 nodes), 0.93 ms (2,000),
1.85 ms (5,000); `propagate` on the 5,000 node fixture median 7.07 ms, p95 8.38 ms, max 9.19 ms;
`computeScenarioResult` median 79.3 ms, p95 95.97 ms, max 101.03 ms (limit 200 ms). The earlier
`computeScenarioResult` run in the table below read 69.3 ms median; machine noise is the likely
difference, as no simulation code changed.

`npm run bench:graph:browser` (3 tests passed, Chromium; values from the last of two runs): `bfs`
median 1.4 ms, p95 2.3 ms, max 3.3 ms; `propagate` 5.4 / 6.0 / 7.6 ms; full scenario result
44.3 / 47.2 / 50.1 ms (limit 500 ms).

### Accepted limitation at 2,000 nodes

The user accepted the 2,000 node scenario-applied results as a documented limitation. R-4.10 requires
these measurements to be recorded and sets no 30 fps target for that fixture, so no threshold is
applied and none is invented here. The experience at this size is not smooth: opening takes about
2.5 minutes, the first two pans run at 11 to 15 fps, a selection with the inspector takes over a second
and the Original/Simulated toggle takes about half a second. Zoom runs at about 58 fps. The figures
accepted were: open about 147 s, pans 11.8, 14.5 and 58.5 fps, zoom 58 to 59 fps, selection 1,141 ms,
toggle 502 / 506 ms (the "After the scoped fix" table above); the final run above is consistent
with them.

## Graph algorithm benchmarks, rerun (P7.8, earlier run)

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
