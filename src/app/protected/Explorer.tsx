import { useCallback, useRef, useState } from 'react';
import { scenarioActions, useProtectedStores, useStoreSelector } from '../../state';
import { Link } from '../router/Link';
import { LocationBadge, SyntheticLabel } from '../worlds/LocationBadge';
import { useSelectedWorld } from '../worlds/useSelectedWorld';
import { LimitationsBlock, excludedTypeLabels } from '../worlds/LimitationsBlock';
import { ScenarioDiffTable } from '../worlds/ScenarioDiffTable';
import { ExplorerCanvas } from './explorer/ExplorerCanvas';
import { useScenarioResetShortcut } from '../worlds/useScenarioResetShortcut';
import { WorldLoadError } from '../worlds/WorldLoadError';

export default function ExplorerView() {
  const selected = useSelectedWorld();
  const stores = useProtectedStores();
  const activeRun = useStoreSelector(stores.scenario, (s) => s.activeRun);
  const run =
    selected.status === 'ready' &&
    activeRun?.worldId === selected.world.id &&
    activeRun.worldRevision === selected.world.revision
      ? activeRun
      : null;
  // Session choice for the compare view. Simulated is the default whenever a run is shown.
  const [compareView, setCompareView] = useState<'original' | 'simulated'>('simulated');
  const showSimulated = compareView === 'simulated';
  const [announcement, setAnnouncement] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The same operation as the Scenario Lab: drop the active run. The World is not touched, and no
  // scenario is saved yet, so there is nothing else to keep.
  const reset = useCallback(() => {
    // The strip with the Reset button and the compare toggle unmount with the run. If focus is in
    // either, by click, Enter or the shortcut, move it to the heading so keyboard users stay on the
    // page instead of falling to the body.
    const active = document.activeElement;
    const inScenarioControls =
      active instanceof HTMLElement && active.closest('[data-scenario-controls]') !== null;
    scenarioActions.resetRun(stores.scenario);
    setCompareView('simulated');
    setAnnouncement('Scenario reset');
    if (inScenarioControls) headingRef.current?.focus();
  }, [stores]);
  useScenarioResetShortcut(run !== null, reset);
  return (
    <section aria-labelledby="view-title" className="space-y-4">
      <h1 id="view-title" ref={headingRef} tabIndex={-1} className="text-2xl font-semibold">
        Explorer
      </h1>
      <p role="status" aria-live="polite" className="sr-only" data-testid="announcement">
        {announcement}
      </p>
      {selected.status === 'empty' ? (
        <div className="space-y-2" data-testid="no-world">
          <p>No world selected. Load the sample or import CSV files to create one.</p>
          <Link to="/app/import" className="underline">
            Go to Import
          </Link>
        </div>
      ) : (
        <>
          <div className="space-y-2" data-testid="selected-world">
            <h2 className="text-lg font-semibold">{selected.item.summary.name}</h2>
            <p className="flex flex-wrap items-center gap-2">
              <LocationBadge location={selected.item.location} />
              {selected.item.summary.isSynthetic && <SyntheticLabel />}
            </p>
            {selected.status === 'ready' ? (
              <p>
                {selected.world.entities.length} entities, {selected.world.relationships.length}{' '}
                relationships
              </p>
            ) : selected.status === 'error' ? (
              <WorldLoadError notOnDevice={selected.notOnDevice} />
            ) : (
              <p role="status">Loading world</p>
            )}
          </div>
          {selected.status === 'ready' && run && (
            <p data-testid="scenario-strip" data-scenario-controls className="text-sm">
              Scenario shown: {run.result.propagation.disrupted.length} disrupted,{' '}
              {run.result.propagation.affected.length} affected,{' '}
              {run.result.diff.affectedRelationshipCount} relationships affected.{' '}
              <Link to="/app/scenarios" className="underline">
                Open Scenario Lab
              </Link>{' '}
              to change it, or reset it here.{' '}
              <button
                type="button"
                className="inline-flex min-h-9 items-center rounded-md border border-border bg-surface px-3 text-sm"
                aria-keyshortcuts="Alt+Shift+R"
                onClick={reset}
              >
                Reset scenario
              </button>{' '}
              <span className="text-fg-muted">Shortcut: Alt+Shift+R.</span>
            </p>
          )}
          {selected.status === 'ready' && run && (
            <fieldset className="space-y-1" data-testid="compare-toggle" data-scenario-controls>
              <legend className="text-sm font-medium">Compare view</legend>
              <div className="flex gap-4">
                {(
                  [
                    ['original', 'Original'],
                    ['simulated', 'Simulated'],
                  ] as const
                ).map(([value, text]) => (
                  <label key={value} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="compare-view"
                      value={value}
                      checked={compareView === value}
                      onChange={() => {
                        setCompareView(value);
                      }}
                    />
                    <span>{text}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {selected.status === 'ready' && run && (
            <section aria-labelledby="explorer-diff-title" className="space-y-2">
              <h2 id="explorer-diff-title" className="text-lg font-semibold">
                Original and simulated compared
              </h2>
              <ScenarioDiffTable
                diff={run.result.diff}
                entities={selected.world.entities}
                idPrefix="explorer-diff"
              />
            </section>
          )}
          {selected.status === 'ready' && run && (
            <LimitationsBlock
              excludedTypes={excludedTypeLabels(selected.world.relationships, run.flowTypes)}
              isSynthetic={selected.item.summary.isSynthetic}
              titleId="explorer-limits-title"
            />
          )}
          {selected.status === 'ready' && (
            <ExplorerCanvas
              world={selected.world}
              layouts={stores.repositories.layouts}
              provenance={stores.repositories.provenance}
              scenario={run && showSimulated ? run.result : null}
              compareView={run ? compareView : undefined}
            />
          )}
        </>
      )}
    </section>
  );
}
