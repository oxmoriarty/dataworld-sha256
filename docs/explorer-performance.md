# Explorer scale and performance (P5.8)

## Known limitation: opening a large world freezes the tab

Dagre layout runs on the main thread, and nothing in the UI shows progress while it runs.
Measured in headless Chromium on a server CPU: about 6 s at 500 nodes and **about 139 s at 2,000
nodes**, during which the tab does not respond. The render threshold (2,000) therefore allows
selections that take minutes to open. Pan and zoom are smooth afterwards (60 fps cap), but that says
nothing about the wait. The threshold and algorithm were left unchanged in P5.8. The "too large"
panel warns that laying out a large selection can take minutes.

Follow-up options, not done yet:

1. Run the layout in a Web Worker and show a "laying out" state with a cancel action.
2. Lower the threshold to a size that lays out in seconds (for example 500 to 1,000).
3. Use a faster layered layout for large graphs, or a cheaper ranker with a quality trade-off.
4. Lay out above about 500 entities only after an explicit "Draw" action, which also stops every
   filter toggle in worlds above 2,000 entities from re-running layout.

Also open: R-4.10 AC2 (30 fps at 500 nodes) is **not verified on a mid-range laptop**; see
Environment below.

Requirement: R-4.10. Target smooth interaction at 500 nodes and 1,500 relationships, benchmark
2,000 nodes and 6,000 relationships, and ask the user to filter above 2,000 rendered nodes.

The PR step in R-4.10 AC1 ("timings recorded in the PR") does not apply here. This project pushes
directly to `main`, so the timings are recorded in this file instead.

## Render threshold

`RENDER_THRESHOLD = 2000` in `src/app/protected/explorer/ExplorerCanvas.tsx`. The count is the
number of entities left after the entity type filters, before anything is drawn. Above it the
Explorer replaces only the React Flow canvas with a "Too large to draw, apply a filter" panel. The
panel says this is a rendering safeguard for the browser, the same for everyone, and not a limit on
world size, and that saving and exporting are not affected.

With the panel shown:

- No layout runs and nothing is drawn, so the panel appears at once (5,000-node fixture: the panel
  test finishes in about 1.6 s including page load).
- Counts, entity and relationship type filters, Show all, search and Reset layout stay on the page.
- Export CSV lives on the Import page and does not depend on the Explorer. Layout saving goes
  through `LayoutRepository` as before. The threshold never applies to creating, saving or
  exporting a world. A unit test (`src/testing/graph-fixtures/exportLarge.test.ts`) exports the
  full 5,000-node fixture.

Layout changes made in P5.8:

- The layout is computed once per world (`layoutWorld` in `src/adapters/flow/toFlow.ts`) and
  reused for filter, selection and drag changes. Before, every filter toggle and every finished
  drag ran dagre again over the whole graph (about 6 s at 500 nodes).
- A world that is itself above the threshold is never laid out whole. Once filters bring it to
  2,000 entities or fewer, only the shown entities and the relationships between them are laid
  out. For these worlds, changing entity type filters can move the remaining nodes. Worlds at or
  under the threshold keep the P5.3 behaviour (layout over the full graph, filters never move
  nodes). Saved position overrides are absolute, so in such a world a moved node stays put while
  the others shift after a filter change, and a saved arrangement can overlap or look different.
  Each filter change here also re-runs layout on the main thread (see the known limitation above).

Unchanged and still in force: `onlyRenderVisibleElements`, the minimap only up to
`MINIMAP_MAX_NODES = 1000` nodes, and edge labels hidden below zoom 0.6 (`labelsVisibleAt`).

## Fixtures and hook

The fixtures are the P4.3 generator (`src/testing/graph-fixtures/generateGraph.ts`, see
[graph-performance.md](graph-performance.md)): 500 / 1,500 (`0x5eed0500`), 2,000 / 6,000
(`0x5eed2000`) and 5,000 / 15,000 (`0x5eed5000`).

`src/testing/e2e/explorerFixtureHook.ts` (installed by `src/testing/e2e/main.tsx`, e2e build only)
publishes `window.__DW_E2E_EXPLORER__.createWorld(name)`. It generates the fixture in the page,
creates the world through the signed-in user's `repositories.worlds.createWorld` and adds it to the
world store, the same way the sample loader does, so the real Explorer route renders it. The hook
finds the protected stores by walking the React tree from `#root`; production code has no test
seam. `npm run scan:dist` fails if `__DW_E2E_` or the fixture marker reaches `dist/`.

## Method

Spec: `e2e/explorer-scale.spec.ts` (500 and 2,000 nodes), run with `npm run bench:explorer` (sets `DW_BENCH_EXPLORER=1`).
The spec is excluded from the default `npm run test:e2e` run in `playwright.config.ts` because the
2,000-node test takes about 3 minutes (see the open time below). The fast 5,000-node safeguard
checks (panel, filters, search, Reset layout, export, filter-to-draw, drag save) are in
`e2e/explorer-scale-safeguard.spec.ts`, which does run in the default `npm run test:e2e`. No
workflow file was changed. Each
run writes `test-results/explorer-scale-500.json` and `explorer-scale-2000.json` (not committed).

For each size the test opens `/app/explorer` signed in, creates the fixture world, waits for the
first node and then:

- **Open time:** wall clock from calling the hook to the first visible node. Includes fixture
  generation, the repository write, dagre layout and the first render.
- **Pan:** 3 runs. Mouse down on the empty pane, 60 Playwright mouse moves of 5 px right and 1 px
  down, mouse up.
- **Zoom:** 3 runs. 25 wheel steps in (`deltaY -120`) then 25 out, over the canvas centre.
- Before timing, the test checks that pan and zoom really change the `.react-flow__viewport`
  transform, so the frame counts measure real viewport changes.
- **Frame rate:** a `requestAnimationFrame` loop records timestamps during each gesture. fps is
  frames divided by elapsed time. The tables also give the 95th percentile and the largest gap
  between frames. This counts frames the page produced on the main thread. It is not a measure of
  frames shown on a physical display, and 60 fps is the cap in this environment.
- **Selection latency:** after Fit view, 9 clicks on different nodes, dispatched inside the page.
  Each sample runs from the click event to `data-selected-key` changing on the canvas, plus the
  next animation frame, so the highlight render is included.
- **Drag:** one node near the canvas centre, 40 mouse moves of 3 px by 1.5 px, frames counted as
  above.
- The 500-node test fails if any pan or zoom run is under 30 fps. There is no pass or fail
  threshold for 2,000 nodes; the numbers are recorded.

At both sizes Fit view starts at or near the 0.05 minimum zoom, so every node is in view and edge
labels are hidden.

## Environment

| Item     | Value                                                                     |
| -------- | ------------------------------------------------------------------------- |
| CPU      | Intel Xeon Platinum 8488C, 8 vCPU (`nproc` 8), Linux 6.1 container, 30 GB |
| Browser  | Chromium 159.0.8154.6, **headless**, Playwright 1.65.2                    |
| Build    | `npm run build:e2e` (Vite production mode, e2e entry)                     |
| Viewport | Playwright default 1280 x 720                                             |

**This is not a mid-range laptop.** R-4.10 AC2 asks for at least 30 fps at 500 nodes on a mid-range
laptop. That condition is **not verified**: the numbers below come from a server CPU in headless
Chromium. The project owner needs to run `npm run bench:explorer` (or the same gestures by hand) on
a mid-range laptop, headed, and record the result here before AC2 can be treated as met.

## Results

Measured on 2026-12-02 in the environment above. Values from the last full `npm run bench:explorer`
run; two earlier runs of the 500-node test gave the same pan and zoom results within 1 fps.

### 500 nodes, 1,500 relationships

| Measure       | Result                                           |
| ------------- | ------------------------------------------------ |
| Open time     | 6.2 s (6.0 to 6.3 s over 4 runs)                 |
| Pan, 3 runs   | 60, 60, 60 fps; p95 gap 16.8 ms; max gap 16.8 ms |
| Zoom, 3 runs  | 60, 60, 60 fps; p95 gap 16.8 ms; max gap 16.8 ms |
| Selection     | median 133.8 ms, max 172 ms (9 samples)          |
| Drag one node | 19.4 fps; p95 gap 116.7 ms; max gap 166.7 ms     |

Pan and zoom stay above the 30 fps target in this environment. One earlier zoom run had a single
33 ms gap (59.4 fps).

### 2,000 nodes, 6,000 relationships

| Measure       | Result                                           |
| ------------- | ------------------------------------------------ |
| Open time     | 138.6 s (139.3 s in an earlier run)              |
| Pan, 3 runs   | 60, 60, 60 fps; p95 gap 16.8 ms; max gap 16.8 ms |
| Zoom, 3 runs  | 60, 60, 60 fps; p95 gap 16.8 ms; max gap 16.8 ms |
| Selection     | median 396.9 ms, max 568.3 ms (9 samples)        |
| Drag one node | 7.8 fps; p95 gap 449.9 ms; max gap 483.2 ms      |

### 5,000 nodes, 15,000 relationships

The panel is shown and no canvas is drawn. The test hides entity types in filter order (by label)
until 2,000 or fewer remain: Assembly, Component, Customer and Distributor (3,861 entities), which
leaves 1,139 entities (Raw material, Retailer, Isolated). These are laid out and drawn, a node can be dragged and saved, and
Show all brings the panel back. That test takes 2.6 s in total.

## Findings and limits

- **Open time at 2,000 nodes is not acceptable for interactive use.** Almost all of it is the
  dagre layout (`computeLayout`, `network-simplex` ranker), which runs on the main thread and
  freezes the tab. In Node the same layout took about 8 s at 500 nodes and about 200 s at 2,000.
  The `longest-path` and `tight-tree` rankers were no faster (10.5 s and 8.6 s at 500; 445 s and
  261 s at 2,000), and `disableOptimalOrderHeuristic` only halved it (4.1 s and 94 s). A faster
  layered layout for large graphs, or running the layout in a worker with a loading state, is
  needed. This is not done in P5.8.
- **Drag is slow** (19 fps at 500, 8 fps at 2,000). Each pointer move rebuilds the node array for
  React Flow. Drag is outside the AC2 pan and zoom target, but it is recorded here.
- **Selection at 2,000** takes about 0.4 s, because the highlight restyles every node and edge.
- Pan and zoom reach the 60 fps cap at both sizes here, helped by `onlyRenderVisibleElements` and
  hidden labels at low zoom. Slower CPUs, integrated GPUs and headed browsers will differ.
- One machine and one browser engine. Re-measure on target hardware before relying on these
  numbers.

## Pan with a scenario applied (500 nodes, 1,500 relationships)

Here "first pan" means the first recorded pan, taken after one warm-up pan and zoom. A cold pan
right after load is not measured. Before the fix the first recorded pan with a scenario applied ran
at 21.0 to 22.9 fps, under the 30 fps target of R-4.10 AC2. Later pans reached 39 to 42 fps, then 60 fps. A CDP trace of the first recorded pan
showed the main thread was not the limit: script time was about 0.24 s, style recalculation and
layout together under 0.05 s. The time was in raster tasks (`DisplayItemList::Raster`) and the
commit that waits for them. About 870 of the 947 drawn edges are affected and dashed, and Skia
rasterises a dashed stroke much more slowly than a solid one.

Checks with a CSS override in the page, first pan fps:

| Override                                 | First pan |
| ---------------------------------------- | --------- |
| none                                     | 26        |
| affected edges solid                     | 60        |
| affected edges 1.5 px wide, still dashed | 26        |
| dash `12 8` instead of `6 4`             | 47        |
| dash `2 3`                               | 15        |
| `will-change: transform` on the viewport | 56 to 58  |

Dash count drives the cost, and stroke width does not. The fix keeps the dash pattern, width and
colour, so every non-colour cue of R-4.8 stays. `src/index.css` promotes `.react-flow__viewport`
to its own compositor layer only while a scenario is active and the pane is being dragged
(`[data-scenario-active='true'] .react-flow__pane.dragging .react-flow__viewport`), so a pan moves
rasterised tiles instead of rasterising the dashed edges again.

The first version of the fix applied `will-change: transform` for as long as a scenario was active.
It lifted the first pan, but at 2,000 nodes it made zoom out extremely slow (see
[graph-performance.md](graph-performance.md)), so it was scoped to the drag. After the scoped fix
at 500 nodes the pan runs at 52.7, 59.1 and 60 fps, zoom at 60, 60 and 60 fps. Selection (median
202 ms) and the view toggle (172 ms to original, 222 ms to simulated) are unchanged within noise.
