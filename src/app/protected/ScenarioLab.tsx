import { ConnectedGroupsLabel, REACHABLE_FROM_SOURCE_LABEL } from '../worlds/metricLabels';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildGraph } from '../../core/graph';
import type { World } from '../../core/model/types';
import {
  ALTERNATIVES_STRUCTURAL_STATEMENT,
  computeScenarioResult,
  defaultFlowTypes as chooseFlowTypes,
  flowTypeMismatch,
} from '../../core/simulation';
import {
  scenarioActions,
  useProtectedStores,
  useStoreSelector,
  type ActiveScenarioRun,
} from '../../state';
import { useLocation } from '../router/history';
import { Link } from '../router/Link';
import { LimitationsBlock } from '../worlds/LimitationsBlock';
import { LocationBadge, SyntheticLabel } from '../worlds/LocationBadge';
import { useSelectedWorld } from '../worlds/useSelectedWorld';
import { useScenarioResetShortcut } from '../worlds/useScenarioResetShortcut';
import {
  SavedScenariosList,
  SaveScenarioPanel,
  type OpenedScenario,
} from './scenario/SavedScenarios';
import { WorldLoadError } from '../worlds/WorldLoadError';

/** Rows shown in a result list before the rest is summarised as a count. */
const LIST_LIMIT = 100;
const FILTER_LIMIT = 50;

const buttonClass =
  'inline-flex min-h-9 items-center rounded-md border border-border bg-surface px-3 text-sm disabled:opacity-60';
const inputClass = 'block w-full rounded-md border border-border bg-surface px-3 py-2 text-fg';

/** Valid, distinct keys from the `entity` query parameters, in first-seen order. */
function entityKeysFromSearch(search: string, valid: ReadonlySet<string>): string[] {
  const keys: string[] = [];
  for (const raw of new URLSearchParams(search).getAll('entity')) {
    if (valid.has(raw) && !keys.includes(raw)) keys.push(raw);
  }
  return keys;
}

function Limited({ items, render }: { items: readonly string[]; render: (key: string) => string }) {
  return (
    <>
      <ul className="list-disc pl-6">
        {items.slice(0, LIST_LIMIT).map((key) => (
          <li key={key}>{render(key)}</li>
        ))}
      </ul>
      {items.length > LIST_LIMIT && <p>and {items.length - LIST_LIMIT} more</p>}
    </>
  );
}

function ScenarioPanel({ world, isSynthetic }: { world: World; isSynthetic: boolean }) {
  const stores = useProtectedStores();
  const location = useLocation();
  const activeRun = useStoreSelector(stores.scenario, (s) => s.activeRun);
  const run =
    activeRun?.worldId === world.id && activeRun.worldRevision === world.revision
      ? activeRun
      : null;

  // Built once per world, never per run.
  const built = useMemo(() => buildGraph(world), [world]);
  const names = useMemo(() => new Map(world.entities.map((e) => [e.key, e.name])), [world]);
  const relationshipTypes = useMemo(() => {
    const labels = new Map<string, string>();
    for (const r of world.relationships) if (!labels.has(r.type)) labels.set(r.type, r.typeLabel);
    return [...labels].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }, [world]);

  const [selected, setSelected] = useState<readonly string[]>(() => {
    if (run) return run.disrupted;
    return entityKeysFromSearch(location.search, new Set(world.entities.map((e) => e.key)));
  });
  const defaultFlowTypes = useMemo(
    () =>
      chooseFlowTypes(
        world.flowTypes,
        relationshipTypes.map(([type]) => type),
      ),
    [world, relationshipTypes],
  );
  const mismatch = useMemo(
    () =>
      flowTypeMismatch(
        world.flowTypes,
        relationshipTypes.map(([type]) => type),
      ),
    [world, relationshipTypes],
  );
  const flowTypesAdjusted = mismatch.unmatchedDeclared.length > 0 || world.flowTypes.length === 0;
  const [flowTypes, setFlowTypes] = useState<readonly string[]>(run?.flowTypes ?? defaultFlowTypes);
  const [filter, setFilter] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [savedReload, setSavedReload] = useState(0);
  const pendingFocus = useRef<'result' | 'selection' | null>(null);
  const noScenarioRef = useRef<HTMLParagraphElement>(null);
  const selectionHeadingRef = useRef<HTMLHeadingElement>(null);

  // Move focus to a stable element after an action removes the focused button.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    (target === 'result' ? noScenarioRef : selectionHeadingRef).current?.focus();
  });

  // A link into an already-mounted Lab preselects its entities (it never runs).
  const validKeys = useMemo(() => new Set(world.entities.map((e) => e.key)), [world]);
  const [seenSearch, setSeenSearch] = useState(location.search);
  if (seenSearch !== location.search) {
    setSeenSearch(location.search);
    const keys = entityKeysFromSearch(location.search, validKeys);
    if (keys.length > 0) setSelected(keys);
  }

  const label = useCallback(
    (key: string) => {
      const name = names.get(key);
      return name === undefined ? key : `${name} (${key})`;
    },
    [names],
  );

  const execute = useCallback(
    (keys: readonly string[], types: readonly string[]) => {
      if (!built.ok || keys.length === 0) return;
      const result = computeScenarioResult(built.value.index, keys, types);
      setAnnouncement(
        `Scenario updated: ${String(result.propagation.disrupted.length)} disrupted, ${String(result.propagation.affected.length)} affected, ${String(result.diff.affectedRelationshipCount)} relationships affected.`,
      );
      scenarioActions.setActiveRun(stores.scenario, {
        worldId: world.id,
        worldRevision: world.revision,
        disrupted: result.propagation.disrupted,
        flowTypes: [...types],
        result,
      });
    },
    [built, stores, world],
  );

  const openSaved = useCallback(
    (opened: OpenedScenario) => {
      const nextRun: ActiveScenarioRun = {
        worldId: world.id,
        worldRevision: world.revision,
        disrupted: opened.disrupted,
        flowTypes: [...opened.flowTypes],
        result: opened.result,
      };
      scenarioActions.setActiveRun(stores.scenario, nextRun);
      scenarioActions.setSaved(stores.scenario, {
        run: nextRun,
        scenarioId: opened.scenario.id,
        resultId: opened.resultId,
      });
      setSelected(opened.disrupted);
      setFlowTypes(opened.flowTypes);
      setAnnouncement(`Opened ${opened.scenario.name}.`);
    },
    [stores, world],
  );

  const reset = useCallback(() => {
    scenarioActions.resetRun(stores.scenario);
    setSelected([]);
    setFlowTypes(defaultFlowTypes);
    setAnnouncement('Scenario reset');
    pendingFocus.current = 'result';
  }, [stores, defaultFlowTypes]);

  // Keyboard shortcut for reset (R-6.6 AC2): Alt+Shift+R, only while a scenario exists.
  useScenarioResetShortcut(run !== null, reset);

  const toggleEntity = (key: string) => {
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };
  const removeEntity = (key: string) => {
    toggleEntity(key);
    pendingFocus.current = 'selection';
  };
  const toggleFlow = (type: string) => {
    const next = flowTypes.includes(type)
      ? flowTypes.filter((t) => t !== type)
      : [...flowTypes, type];
    setFlowTypes(next);
    if (run) execute(run.disrupted, next);
  };

  const needle = filter.trim().toLowerCase();
  const matches = world.entities.filter(
    (e) =>
      needle === '' ||
      e.name.toLowerCase().includes(needle) ||
      e.key.toLowerCase().includes(needle),
  );

  if (!built.ok) {
    return <p role="alert">This world is not a valid graph, so no scenario can run.</p>;
  }

  const result = run?.result;
  const propagation = result?.propagation;
  const excluded = relationshipTypes
    .filter(([type]) => !(run?.flowTypes ?? flowTypes).includes(type))
    .map(([, typeLabel]) => typeLabel);
  const selectionChanged =
    run !== null &&
    (selected.length !== run.disrupted.length || selected.some((k) => !run.disrupted.includes(k)));

  return (
    <div className="space-y-6">
      <section aria-labelledby="pick-title" className="space-y-3">
        <h2 id="pick-title" className="text-lg font-semibold">
          Entities to disrupt
        </h2>
        <div className="max-w-md space-y-1">
          <label htmlFor="entity-filter" className="block text-sm font-medium">
            Find entity
          </label>
          <input
            id="entity-filter"
            type="search"
            className={inputClass}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
            }}
          />
        </div>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">
            Matching entities (
            {matches.length > FILTER_LIMIT ? `first ${String(FILTER_LIMIT)} of ` : ''}
            {matches.length})
          </legend>
          <ul className="max-h-64 overflow-y-auto" data-testid="entity-options">
            {matches.slice(0, FILTER_LIMIT).map((e) => (
              <li key={e.key}>
                <label className="flex items-center gap-2 py-1">
                  <input
                    type="checkbox"
                    checked={selected.includes(e.key)}
                    onChange={() => {
                      toggleEntity(e.key);
                    }}
                  />
                  <span>{label(e.key)}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        <div>
          <h3 ref={selectionHeadingRef} tabIndex={-1} className="text-sm font-medium">
            Selected entities ({selected.length})
          </h3>
          {selected.length === 0 ? (
            <p className="text-fg-muted">None selected.</p>
          ) : (
            <ul className="flex flex-wrap gap-2" data-testid="selected-entities">
              {selected.map((key) => (
                <li key={key}>
                  <button
                    type="button"
                    className={buttonClass}
                    aria-label={`Remove ${label(key)}`}
                    onClick={() => {
                      removeEntity(key);
                    }}
                  >
                    {label(key)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <fieldset className="space-y-1">
        <legend className="text-lg font-semibold">Flow types</legend>
        {flowTypesAdjusted && (
          <p className="text-sm text-fg-muted" data-testid="flow-types-note">
            {world.flowTypes.length === 0
              ? 'This world declares no flow types, so every relationship type is treated as flow by default. Untick types to exclude them.'
              : `This world declares flow types that no relationship uses: ${mismatch.unmatchedDeclared.join(', ')}. ${
                  mismatch.notFlow.length === 0
                    ? 'All of its relationship types are treated as flow.'
                    : `These relationship types are not treated as flow unless you tick them: ${mismatch.notFlow.join(', ')}.`
                }`}
          </p>
        )}
        <ul>
          {relationshipTypes.map(([type, typeLabel]) => (
            <li key={type}>
              <label className="flex items-center gap-2 py-1">
                <input
                  type="checkbox"
                  checked={flowTypes.includes(type)}
                  onChange={() => {
                    toggleFlow(type);
                  }}
                />
                <span>{typeLabel}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={selected.length === 0}
          onClick={() => {
            execute(selected, flowTypes);
          }}
        >
          Run scenario
        </button>
        {run && (
          <button
            type="button"
            className={buttonClass}
            aria-keyshortcuts="Alt+Shift+R"
            onClick={reset}
          >
            Reset scenario
          </button>
        )}
      </div>
      <p role="status" aria-live="polite" className="sr-only" data-testid="announcement">
        {announcement}
      </p>
      {run && <p className="text-sm text-fg-muted">Keyboard shortcut for reset: Alt+Shift+R.</p>}

      {run && result && propagation ? (
        <section aria-labelledby="result-title" className="space-y-4" data-testid="scenario-result">
          <h2 id="result-title" className="text-lg font-semibold">
            Result
          </h2>
          {selectionChanged && (
            <p role="status">
              The selection changed since the last run. Run the scenario again to update.
            </p>
          )}
          <p data-testid="result-summary">
            {propagation.disrupted.length} disrupted, {propagation.affected.length} affected,{' '}
            {result.diff.affectedRelationshipCount} relationships affected.
          </p>
          <div>
            <h3 className="font-medium">Disrupted entities</h3>
            <Limited items={propagation.disrupted} render={label} />
          </div>
          {propagation.noAffected ? (
            <p data-testid="no-affected">
              No downstream entities are affected by the selected flow types.
            </p>
          ) : (
            <div>
              <h3 className="font-medium">
                Affected entities (hops from nearest disrupted entity)
              </h3>
              <Limited
                items={propagation.affected}
                render={(key) => `${label(key)}: ${String(propagation.hops.get(key) ?? 0)}`}
              />
            </div>
          )}
          <SaveScenarioPanel
            world={world}
            run={run}
            onSaved={() => {
              setSavedReload((n) => n + 1);
            }}
          />
          <div data-testid="scenario-compare">
            <h3 className="font-medium">Before and after</h3>
            <ul className="list-disc pl-6">
              <li>
                {REACHABLE_FROM_SOURCE_LABEL}: {result.diff.sourceReachable.before} before,{' '}
                {result.diff.sourceReachable.after} after
              </li>
              <li>
                <ConnectedGroupsLabel />: {result.diff.weakComponents.before} before,{' '}
                {result.diff.weakComponents.after} after
              </li>
            </ul>
          </div>
          <div data-testid="scenario-alternatives" className="space-y-2">
            <h3 className="font-medium">Alternatives</h3>
            <p>{ALTERNATIVES_STRUCTURAL_STATEMENT}</p>
            <p className="text-sm text-fg-muted">
              Substitute entities are listed only for downstream entities that are not disrupted
              themselves.
            </p>
            {result.alternatives.substitutes.length === 0 ? (
              <p>No substitute entities to list.</p>
            ) : (
              <ul className="list-disc pl-6">
                {result.alternatives.substitutes.slice(0, LIST_LIMIT).map((s) => (
                  <li key={`${s.disrupted}>${s.downstream}`}>
                    {label(s.disrupted)} to {label(s.downstream)}:{' '}
                    {s.candidates.length === 0
                      ? 'no other entity of the same type supplies it'
                      : s.candidates.map(label).join(', ')}
                  </li>
                ))}
              </ul>
            )}
            {result.alternatives.substitutes.length > LIST_LIMIT && (
              <p>and {result.alternatives.substitutes.length - LIST_LIMIT} more</p>
            )}
            {propagation.affected.length > 0 && (
              <>
                <h4 className="font-medium">Affected entities with no path from a source</h4>
                {(() => {
                  const without = propagation.affected.filter(
                    (k) => result.alternatives.retainsUpstreamPath.get(k) !== true,
                  );
                  return without.length === 0 ? (
                    <p>Every affected entity still has a path from a source entity.</p>
                  ) : (
                    <Limited items={without} render={label} />
                  );
                })()}
              </>
            )}
          </div>
        </section>
      ) : (
        <p data-testid="no-scenario" ref={noScenarioRef} tabIndex={-1}>
          No scenario is active. Select entities and run.
        </p>
      )}

      <SavedScenariosList world={world} reloadKey={savedReload} onOpen={openSaved} />

      <LimitationsBlock excludedTypes={excluded} isSynthetic={isSynthetic} titleId="limits-title" />
    </div>
  );
}

export default function ScenarioLabView() {
  const selected = useSelectedWorld();
  return (
    <section aria-labelledby="view-title" className="space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Scenario Lab
      </h1>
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
          </div>
          {selected.status === 'ready' ? (
            <ScenarioPanel
              key={`${selected.world.id}@${String(selected.world.revision)}`}
              world={selected.world}
              isSynthetic={selected.item.summary.isSynthetic}
            />
          ) : selected.status === 'error' ? (
            <WorldLoadError notOnDevice={selected.notOnDevice} />
          ) : (
            <p role="status">Loading world</p>
          )}
        </>
      )}
    </section>
  );
}
