import { useMemo } from 'react';
import {
  GLOSSARY,
  buildReport,
  reportFilename,
  reportToJson,
  reportToMarkdown,
  type GlossaryEntry,
  type ImpactReport,
} from '../../core/report';
import type { World } from '../../core/model/types';
import { useProtectedStores, useStoreSelector, type ActiveScenarioRun } from '../../state';
import { secondaryButtonClass } from '../public/FormField';
import { Link } from '../router/Link';
import { GlossaryTerm } from '../worlds/GlossaryTerm';
import { LocationBadge, SyntheticLabel } from '../worlds/LocationBadge';
import { useSelectedWorld } from '../worlds/useSelectedWorld';
import { explorerEntityHref } from '../worlds/entityParam';
import { provenanceHref } from '../worlds/provenanceParams';
import { downloadTextFile } from '../worlds/downloadFile';

/** Rows shown in a report list before the rest is summarised as a count. */
const LIST_LIMIT = 100;

/** One timestamp per run, taken when the run is first shown, so re-rendering never changes it. */
const generatedAtByRun = new WeakMap<ActiveScenarioRun, number>();
function generatedAtFor(run: ActiveScenarioRun): number {
  let at = generatedAtByRun.get(run);
  if (at === undefined) {
    at = Date.now();
    generatedAtByRun.set(run, at);
  }
  return at;
}

const GLOSSARY_BY_TERM = new Map<string, GlossaryEntry>(GLOSSARY.map((g) => [g.term, g]));

/** A glossary term from the report, with its one-line explanation as a tooltip. */
function Term({ name, children }: { name: string; children?: string }) {
  const entry = GLOSSARY_BY_TERM.get(name);
  if (!entry) return <>{children ?? name}</>;
  return (
    <GlossaryTerm term={entry.term} explanation={entry.explanation}>
      {children}
    </GlossaryTerm>
  );
}

const linkClass = 'underline';

function EntityLink({
  entityKey,
  names,
}: {
  entityKey: string;
  names: ReadonlyMap<string, string>;
}) {
  const name = names.get(entityKey);
  return (
    <Link to={explorerEntityHref(entityKey)} className={linkClass}>
      {name === undefined ? entityKey : `${name} (${entityKey})`}
    </Link>
  );
}

function More({ total }: { total: number }) {
  return total > LIST_LIMIT ? <p>and {total - LIST_LIMIT} more</p> : null;
}

const formatTime = (ms: number): string => new Date(ms).toISOString();

type Names = ReadonlyMap<string, string>;

function ReportBody({ report, names }: { report: ImpactReport; names: Names }) {
  const { counts } = report.summary;
  const noUpstream = report.alternatives.retainsUpstreamPath.filter((r) => !r.retains);
  return (
    <article className="space-y-6" data-testid="report" aria-labelledby="report-title">
      <h2 id="report-title" className="text-xl font-semibold">
        Impact report
      </h2>

      <section aria-labelledby="report-summary" className="space-y-1 break-inside-avoid">
        <h3 id="report-summary" className="text-lg font-semibold">
          Summary
        </h3>
        {report.summary.sentences.map((s) => (
          <p key={s}>{s}</p>
        ))}
      </section>

      <section aria-labelledby="report-about" className="space-y-1 break-inside-avoid">
        <h3 id="report-about" className="text-lg font-semibold">
          Scenario and dataset
        </h3>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
          <dt className="font-medium">Scenario</dt>
          <dd data-testid="report-scenario-id">
            {report.scenarioId ?? 'Unsaved session scenario'}
          </dd>
          <dt className="font-medium">Generated</dt>
          <dd data-testid="report-generated">
            {report.generatedAt === null
              ? 'not available'
              : `${formatTime(report.generatedAt)} UTC`}
          </dd>
          <dt className="font-medium">Dataset</dt>
          <dd>
            {report.dataset.name}
            {report.dataset.isSynthetic ? ' (synthetic data)' : ''}
          </dd>
          <dt className="font-medium">Dataset hash</dt>
          <dd data-testid="report-dataset-hash" className="break-all">
            {report.dataset.datasetHash ?? 'not available'}
          </dd>
          <dt className="font-medium">Disruption type</dt>
          <dd>{report.disruptionType}</dd>
          <dt className="font-medium">
            <Term name="Flow type">Flow types</Term>
          </dt>
          <dd>{report.flowTypes.join(', ') || 'none'}</dd>
        </dl>
      </section>

      <section aria-labelledby="report-disrupted" className="space-y-1">
        <h3 id="report-disrupted" className="text-lg font-semibold">
          <Term name="Disrupted entity">Disrupted entities</Term> ({report.disrupted.length})
        </h3>
        <ul className="list-disc pl-6" data-testid="report-disrupted">
          {report.disrupted.slice(0, LIST_LIMIT).map((e) => (
            <li key={e.key}>
              <EntityLink entityKey={e.key} names={names} />, {e.typeLabel}, {report.disruptionType}
            </li>
          ))}
        </ul>
        <More total={report.disrupted.length} />
        {report.unknownDisrupted.length > 0 && (
          <p>Not in the dataset and not used: {report.unknownDisrupted.join(', ')}.</p>
        )}
      </section>

      <section aria-labelledby="report-assumptions" className="space-y-1 break-inside-avoid">
        <h3 id="report-assumptions" className="text-lg font-semibold">
          Assumptions
        </h3>
        <ul className="list-disc pl-6">
          {report.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="report-affected" className="space-y-2">
        <h3 id="report-affected" className="text-lg font-semibold">
          <Term name="Affected entity">Affected entities</Term> ({counts.affectedEntities})
        </h3>
        {report.affectedByType.length === 0 ? (
          <p data-testid="report-no-affected">
            No downstream entities are affected by the selected flow types.
          </p>
        ) : (
          <>
            <p className="text-sm text-fg-muted">
              Each entity shows its number of <Term name="Hop">hops</Term> from the nearest
              disrupted entity.
            </p>
            {report.affectedByType.map((g) => (
              <div key={g.type} className="space-y-1" data-testid="report-affected-group">
                <h4 className="font-medium">
                  {g.typeLabel} ({g.entities.length})
                </h4>
                <ul className="list-disc pl-6">
                  {g.entities.slice(0, LIST_LIMIT).map((e) => (
                    <li key={e.key}>
                      <EntityLink entityKey={e.key} names={names} />: {e.hops}{' '}
                      {e.hops === 1 ? 'hop' : 'hops'}
                    </li>
                  ))}
                </ul>
                <More total={g.entities.length} />
              </div>
            ))}
          </>
        )}
      </section>

      <section aria-labelledby="report-relationships" className="space-y-1">
        <h3 id="report-relationships" className="text-lg font-semibold">
          Affected <Term name="Relationship">relationships</Term> ({counts.affectedRelationships})
        </h3>
        {report.affectedRelationships.length === 0 ? (
          <p>No relationships are affected.</p>
        ) : (
          <ul className="list-disc pl-6">
            {report.affectedRelationships.slice(0, LIST_LIMIT).map((r) => (
              <li key={r.key}>
                <EntityLink entityKey={r.source} names={names} /> {r.typeLabel}{' '}
                <EntityLink entityKey={r.destination} names={names} />
              </li>
            ))}
          </ul>
        )}
        <More total={report.affectedRelationships.length} />
      </section>

      <section aria-labelledby="report-paths" className="space-y-1">
        <h3 id="report-paths" className="text-lg font-semibold">
          <Term name="Dependency path">Dependency paths</Term> ({counts.dependencyPaths})
        </h3>
        {report.dependencyPaths.length === 0 ? (
          <p>No dependency paths to list.</p>
        ) : (
          <ul className="list-disc pl-6" data-testid="report-paths">
            {report.dependencyPaths.slice(0, LIST_LIMIT).map((p) => (
              <li key={p.target}>
                {p.entities.map((k, i) => (
                  <span key={`${String(i)}:${k}`}>
                    {i > 0 && ' then '}
                    <EntityLink entityKey={k} names={names} />
                  </span>
                ))}
              </li>
            ))}
          </ul>
        )}
        <More total={report.dependencyPaths.length} />
      </section>

      <section aria-labelledby="report-alternatives" className="space-y-2">
        <h3 id="report-alternatives" className="text-lg font-semibold">
          Alternatives
        </h3>
        <p>{report.alternatives.statement}</p>
        <h4 className="font-medium">
          <Term name="Substitute">Substitute entities</Term> (
          {report.alternatives.substitutes.length})
        </h4>
        {report.alternatives.substitutes.length === 0 ? (
          <p>No substitute entities to list.</p>
        ) : (
          <ul className="list-disc pl-6">
            {report.alternatives.substitutes.slice(0, LIST_LIMIT).map((s) => (
              <li key={`${s.disrupted}>${s.downstream}`}>
                <EntityLink entityKey={s.disrupted} names={names} /> to{' '}
                <EntityLink entityKey={s.downstream} names={names} />:{' '}
                {s.candidates.length === 0
                  ? 'no other entity of the same type supplies it'
                  : s.candidates.map((c, i) => (
                      <span key={c}>
                        {i > 0 && ', '}
                        <EntityLink entityKey={c} names={names} />
                      </span>
                    ))}
              </li>
            ))}
          </ul>
        )}
        <More total={report.alternatives.substitutes.length} />
        {counts.affectedEntities > 0 && (
          <>
            <h4 className="font-medium">
              Affected entities with no <Term name="Retains upstream path">path from a source</Term>{' '}
              ({noUpstream.length})
            </h4>
            {noUpstream.length === 0 ? (
              <p>Every affected entity still has a path from a source entity.</p>
            ) : (
              <ul className="list-disc pl-6">
                {noUpstream.slice(0, LIST_LIMIT).map((r) => (
                  <li key={r.key}>
                    <EntityLink entityKey={r.key} names={names} />
                  </li>
                ))}
              </ul>
            )}
            <More total={noUpstream.length} />
          </>
        )}
      </section>

      <section aria-labelledby="report-network" className="space-y-1 break-inside-avoid">
        <h3 id="report-network" className="text-lg font-semibold">
          Network changes
        </h3>
        <ul className="list-disc pl-6">
          {report.networkChanges.map((c) => (
            <li key={c.label}>
              <GlossaryTerm term={c.label} explanation={c.explanation} />: {c.before} before,{' '}
              {c.after} after
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="report-limits"
        className="space-y-1 break-inside-avoid"
        data-testid="limitations"
      >
        <h3 id="report-limits" className="text-lg font-semibold">
          Limitations
        </h3>
        <ul className="list-disc pl-6">
          {report.limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="report-glossary" className="space-y-1 break-inside-avoid">
        <h3 id="report-glossary" className="text-lg font-semibold">
          Glossary
        </h3>
        <dl className="space-y-1" data-testid="report-glossary">
          {report.glossary.map((g) => (
            <div key={g.term}>
              <dt className="font-medium">{g.term}</dt>
              <dd>{g.explanation}</dd>
            </div>
          ))}
        </dl>
      </section>
    </article>
  );
}

function ReportPanel({ world, run }: { world: World; run: ActiveScenarioRun }) {
  const stores = useProtectedStores();
  const scenarioId = useStoreSelector(stores.scenario, (s) => s.activeScenarioId);
  const generatedAt = generatedAtFor(run);
  const report = useMemo(
    () => buildReport(world, { scenarioId, generatedAt }, run.result),
    [world, scenarioId, generatedAt, run],
  );
  const names = useMemo(() => new Map(world.entities.map((e) => [e.key, e.name])), [world]);
  return (
    <>
      <div className="flex flex-wrap gap-2 print:hidden" data-testid="report-downloads">
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => {
            downloadTextFile(
              reportFilename(report, 'json'),
              reportToJson(report),
              'application/json',
            );
          }}
        >
          Download JSON
        </button>
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={() => {
            downloadTextFile(
              reportFilename(report, 'md'),
              reportToMarkdown(report),
              'text/markdown',
            );
          }}
        >
          Download Markdown
        </button>
        <Link to={provenanceHref('scenario_report')} className={secondaryButtonClass}>
          Create provenance record from this report
        </Link>
      </div>
      <ReportBody report={report} names={names} />
    </>
  );
}

export default function ReportsView() {
  const selected = useSelectedWorld();
  const stores = useProtectedStores();
  const activeRun = useStoreSelector(stores.scenario, (s) => s.activeRun);
  const run =
    selected.status === 'ready' &&
    activeRun?.worldId === selected.world.id &&
    activeRun.worldRevision === selected.world.revision
      ? activeRun
      : null;
  return (
    <section aria-labelledby="view-title" className="space-y-4">
      <h1 id="view-title" className="text-2xl font-semibold">
        Reports
      </h1>
      {selected.status === 'empty' ? (
        <div className="space-y-2" data-testid="no-world">
          <p>No world selected. Load the sample or import CSV files to create one.</p>
          <Link to="/app/import" className="underline print:hidden">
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
          {selected.status === 'error' ? (
            <p role="alert">Could not load this world. Try selecting it again.</p>
          ) : selected.status === 'loading' ? (
            <p role="status">Loading world</p>
          ) : run ? (
            <ReportPanel
              key={`${selected.world.id}@${String(selected.world.revision)}`}
              world={selected.world}
              run={run}
            />
          ) : (
            <div className="space-y-2" data-testid="no-scenario">
              <p>No scenario is active, so there is no report. Run a scenario to create one.</p>
              <Link to="/app/scenarios" className="underline print:hidden">
                Go to Scenario Lab
              </Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}
