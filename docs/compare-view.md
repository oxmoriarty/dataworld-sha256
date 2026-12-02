# Compare view (P7.7, R-6.5, R-4.11)

## What ships

- An **Original / Simulated** radio group ("Compare view") in the Explorer, shown only while a
  scenario run applies to the open world. Simulated is the default. It works with the arrow keys
  and Tab like any radio group.
- **Original** passes no scenario to the canvas. The canvas, the legend and the inspector then show
  no disruption styling, role or path (R-6.5 AC3). `data-scenario-active` is `false` and
  `data-compare-view` is `original`. Layout is computed once per world and does not run again when
  the view changes.
- A **diff table** (R-6.5 AC2) under the toggle, with the limitations block (R-6.7) next to it:
  entities changed state, relationships affected, entities reachable from a source before and
  after, and connected (weak) components before and after the disrupted entities are removed.

## Decision: no side-by-side view

R-6.5 AC1 allows a side-by-side view with a synchronised viewport only if it meets the R-4.10
performance target. Otherwise the diff table ships and the change is recorded. This is that
record: **side-by-side is not shipped.**

Evidence, from [explorer-performance.md](explorer-performance.md) (P5.8, headless Chromium on an
8 vCPU server CPU, not a mid-range laptop):

- Opening a world runs dagre on the main thread: 6.2 s at 500 nodes and 138.6 s at 2,000 nodes.
  A second canvas would run a second layout, or need the first layout shared, and one canvas
  already blocks the tab for that long.
- Selection restyles every node and edge (median 133.8 ms at 500 nodes, 396.9 ms at 2,000). Two
  synchronised canvases would repeat that work for each interaction.
- Pan and zoom reached 60 fps at both sizes on that server CPU, so the R-4.10 AC2 pan and zoom
  target was met there. Drag (19.4 fps at 500 nodes, 7.8 fps at 2,000) is outside the AC2 target and
  is not used as evidence. AC2 is still not verified on a mid-range laptop, and no run on one exists.

Two canvases would roughly double layout and restyle cost on the main thread, and the laptop
run that would show whether the target still holds does not exist. The decision rests on layout
time, restyle cost and that missing run, not on a measured miss of AC2. Revisit after the layout runs in a worker and drag no longer rebuilds
the node array (follow-ups listed in explorer-performance.md).

## Tests

`src/app/protected/Explorer.test.tsx` (toggle, inspector, keyboard, diff values, axe) and
`e2e/explorer-compare.spec.ts`.
