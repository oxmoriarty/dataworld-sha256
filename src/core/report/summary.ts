/**
 * Plain-language summary templates (R-7.1 AC2, AC3). Connectivity facts only. Every number comes
 * from `ReportCounts`, which `buildReport` computes from the report lists (AC1).
 */

export interface ReportCounts {
  readonly disrupted: number;
  readonly unknownDisrupted: number;
  readonly affectedEntities: number;
  readonly affectedRelationships: number;
  readonly dependencyPaths: number;
}

const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** One sentence per template, in order. */
export function summarySentences(counts: ReportCounts): string[] {
  const out: string[] = [];
  if (counts.disrupted === 0) {
    out.push('No valid entity was set to offline in this scenario, so nothing is affected.');
  } else {
    out.push(`This scenario sets ${plural(counts.disrupted, 'entity', 'entities')} to offline.`);
    if (counts.affectedEntities === 0) {
      out.push(
        `No entity can be reached downstream from ${counts.disrupted === 1 ? 'it' : 'them'}, so no entity is affected.`,
      );
    } else {
      out.push(
        `${plural(counts.affectedEntities, 'entity is', 'entities are')} affected, meaning reachable downstream through ${plural(counts.affectedRelationships, 'relationship', 'relationships')} that start at a disrupted or affected entity.`,
      );
      out.push(
        `The report lists ${plural(counts.dependencyPaths, 'dependency path', 'dependency paths')}, one for each affected entity.`,
      );
    }
  }
  if (counts.unknownDisrupted > 0) {
    out.push(
      `${plural(counts.unknownDisrupted, 'requested entity key is', 'requested entity keys are')} not in the dataset and ${counts.unknownDisrupted === 1 ? 'was' : 'were'} ignored.`,
    );
  }
  out.push('The results describe network connectivity only.');
  return out;
}
