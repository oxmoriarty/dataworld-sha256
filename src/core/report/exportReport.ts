/**
 * Deterministic JSON and Markdown export of an impact report (R-7.3, design 9). Pure: no DOM, no
 * clock. Equal reports give byte-identical text. The only time in the output is `generatedAt`,
 * supplied by the caller: the JSON field of that name and the Markdown line "Generated:". Drop
 * that one field or line before hashing a payload (R-7.3 AC1).
 *
 * Exports are the full record: lists are never truncated.
 */
import { compareKeys } from '../graph/graphIndex';
import type { ImpactReport } from './buildReport';

/** Bump when the JSON shape changes. */
export const REPORT_JSON_FORMAT = 'dataworld.impact-report';
export const REPORT_JSON_FORMAT_VERSION = 1;

function canonical(value: unknown, indent: string): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Cannot export a non-finite number.');
    return String(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = (value as unknown[]).map((v) => `${inner}${canonical(v, inner)}`);
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  const entries: [string, unknown][] =
    value instanceof Map
      ? [...(value as Map<unknown, unknown>)].map(([k, v]) => [String(k), v])
      : Object.entries(value as Record<string, unknown>);
  const kept = entries.filter(([, v]) => v !== undefined).sort((a, b) => compareKeys(a[0], b[0]));
  if (kept.length === 0) return '{}';
  const props = kept.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${canonical(v, inner)}`);
  return `{\n${props.join(',\n')}\n${indent}}`;
}

/** Canonical JSON: keys in UTF-16 code-unit order, 2-space indent, LF, trailing newline. */
export function reportToJson(report: ImpactReport): string {
  return (
    canonical(
      { format: REPORT_JSON_FORMAT, formatVersion: REPORT_JSON_FORMAT_VERSION, ...report },
      '',
    ) + '\n'
  );
}

/**
 * Escapes user-supplied text for use inside one Markdown line. Line breaks become spaces.
 * Backslash-escapes the characters that start emphasis, code, links, images, HTML, tables,
 * headings or entities, and the start of a bare URL. A leading list or setext marker is
 * escaped too, so a name cannot open a list, heading or quote.
 */
export function escapeMarkdown(text: string): string {
  const flat = text.replace(/[\r\n\u0085\u2028\u2029\t\v\f]+/gu, ' ').trim();
  return flat
    .replace(/[\\`*_[\]()<>#|~&!{}]/gu, '\\$&')
    .replace(/:(?=\/\/)/gu, '\\:')
    .replace(/^([+\-=>])/u, '\\$1')
    .replace(/^(\d+)([.)])/u, '$1\\$2');
}

const md = escapeMarkdown;

/** Replaces each run of characters outside `[A-Za-z0-9._-]` with one hyphen. */
function slugPart(text: string, fallback: string): string {
  const slug = text
    .replace(/[^A-Za-z0-9._-]+/gu, '-')
    .replace(/^[-.]+|[-.]+$/gu, '')
    .slice(0, 60)
    .replace(/[-.]+$/u, '');
  return slug === '' ? fallback : slug;
}

/** `impact-report-<dataset name>-<scenario id or unsaved>.<json|md>`. Derived from the report only. */
export function reportFilename(report: ImpactReport, extension: 'json' | 'md'): string {
  const world = slugPart(report.dataset.name, 'world');
  const scenario = report.scenarioId === null ? 'unsaved' : slugPart(report.scenarioId, 'scenario');
  return `impact-report-${world}-${scenario}.${extension}`;
}

const hopsText = (n: number): string => `${String(n)} ${n === 1 ? 'hop' : 'hops'}`;

export function reportToMarkdown(report: ImpactReport): string {
  const names = new Map<string, string>();
  for (const e of report.disrupted) names.set(e.key, e.name);
  for (const g of report.affectedByType) for (const e of g.entities) names.set(e.key, e.name);
  const ent = (key: string): string => {
    const name = names.get(key);
    return name === undefined ? md(key) : `${md(name)} (${md(key)})`;
  };
  const { counts } = report.summary;
  const out: string[] = [];
  const line = (s = ''): void => {
    out.push(s);
  };
  const bullets = (items: readonly string[]): void => {
    for (const i of items) line(`- ${i}`);
    line();
  };

  line('# Impact report');
  line();
  line('## Summary');
  line();
  for (const s of report.summary.sentences) {
    line(md(s));
    line();
  }

  line('## Scenario and dataset');
  line();
  bullets([
    `Scenario: ${report.scenarioId === null ? 'Unsaved session scenario' : md(report.scenarioId)}`,
    `Generated: ${report.generatedAt === null ? 'not available' : `${new Date(report.generatedAt).toISOString()} UTC`}`,
    `Dataset: ${md(report.dataset.name)}${report.dataset.isSynthetic ? ' (synthetic data)' : ''}`,
    `Dataset hash: ${report.dataset.datasetHash === null ? 'not available' : md(report.dataset.datasetHash)}`,
    `Disruption type: ${md(report.disruptionType)}`,
    `Flow types: ${report.flowTypes.length === 0 ? 'none' : report.flowTypes.map(md).join(', ')}`,
  ]);

  line(`## Disrupted entities (${String(report.disrupted.length)})`);
  line();
  if (report.disrupted.length > 0) {
    bullets(
      report.disrupted.map(
        (e) => `${md(e.name)} (${md(e.key)}), ${md(e.typeLabel)}, ${md(report.disruptionType)}`,
      ),
    );
  }
  if (report.unknownDisrupted.length > 0) {
    line(`Not in the dataset and not used: ${report.unknownDisrupted.map(md).join(', ')}.`);
    line();
  }

  line('## Assumptions');
  line();
  bullets(report.assumptions.map(md));

  line(`## Affected entities (${String(counts.affectedEntities)})`);
  line();
  if (report.affectedByType.length === 0) {
    line('No downstream entities are affected by the selected flow types.');
    line();
  } else {
    line('Each entity shows its number of hops from the nearest disrupted entity.');
    line();
    for (const g of report.affectedByType) {
      line(`### ${md(g.typeLabel)} (${String(g.entities.length)})`);
      line();
      bullets(g.entities.map((e) => `${md(e.name)} (${md(e.key)}): ${hopsText(e.hops)}`));
    }
  }

  line(`## Affected relationships (${String(counts.affectedRelationships)})`);
  line();
  if (report.affectedRelationships.length === 0) {
    line('No relationships are affected.');
    line();
  } else {
    bullets(
      report.affectedRelationships.map(
        (r) => `${ent(r.source)} ${md(r.typeLabel)} ${ent(r.destination)}`,
      ),
    );
  }

  line(`## Dependency paths (${String(counts.dependencyPaths)})`);
  line();
  if (report.dependencyPaths.length === 0) {
    line('No dependency paths to list.');
    line();
  } else {
    bullets(report.dependencyPaths.map((p) => p.entities.map(ent).join(' then ')));
  }

  const noUpstream = report.alternatives.retainsUpstreamPath.filter((r) => !r.retains);
  line('## Alternatives');
  line();
  line(md(report.alternatives.statement));
  line();
  line(`### Substitute entities (${String(report.alternatives.substitutes.length)})`);
  line();
  if (report.alternatives.substitutes.length === 0) {
    line('No substitute entities to list.');
    line();
  } else {
    bullets(
      report.alternatives.substitutes.map(
        (s) =>
          `${ent(s.disrupted)} to ${ent(s.downstream)}: ${
            s.candidates.length === 0
              ? 'no other entity of the same type supplies it'
              : s.candidates.map(ent).join(', ')
          }`,
      ),
    );
  }
  if (counts.affectedEntities > 0) {
    line(`### Affected entities with no path from a source (${String(noUpstream.length)})`);
    line();
    if (noUpstream.length === 0) {
      line('Every affected entity still has a path from a source entity.');
      line();
    } else {
      bullets(noUpstream.map((r) => ent(r.key)));
    }
  }

  line('## Network changes');
  line();
  bullets(
    report.networkChanges.map(
      (c) =>
        `${md(c.label)}: ${String(c.before)} before, ${String(c.after)} after. ${md(c.explanation)}`,
    ),
  );

  line('## Limitations');
  line();
  bullets(report.limitations.map(md));

  line('## Glossary');
  line();
  bullets(report.glossary.map((g) => `**${md(g.term)}**: ${md(g.explanation)}`));

  while (out[out.length - 1] === '') out.pop();
  return out.join('\n') + '\n';
}
