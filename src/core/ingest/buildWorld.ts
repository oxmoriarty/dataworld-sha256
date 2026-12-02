/**
 * World construction (R-2.1, R-2.5 AC1). Runs the P3.2 validation (which uses P3.1
 * normalization), assembles a World from the valid rows and confirms integrity with buildGraph
 * and validateNewWorld. Domain independent: world metadata comes from the caller. Pure and
 * deterministic: the same input always yields the same canonical World.
 *
 * Mode B derives entities from the edge table, so it cannot carry entity descriptions or entity
 * attributes (R-2.3 lists none). Equivalence between the modes holds for data expressible in both.
 */
import { buildGraph, type GraphWarning } from '../graph';
import { validateNewWorld } from '../model/validate';
import type { World } from '../model/types';
import { validation, type ValidationError } from '../result/errors';
import { err, ok, type Result } from '../result/result';
import type { Issue } from './importIssues';
import type { EdgeMapping, EntityMapping, RelationshipMapping } from './mapping';
import {
  type ImportCounts,
  type ImportSource,
  validateModeA,
  validateModeB,
  type ValidateOptions,
} from './validateImport';

/** World fields the caller supplies; the importer never invents them. */
export interface WorldMetadata {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly sourceLabel: string;
  readonly isSynthetic: boolean;
  readonly flowTypes: readonly string[];
  readonly createdAt: number;
  readonly revision: number;
}

export type BuildWorldInput = (
  | {
      readonly mode: 'A';
      readonly entities: ImportSource<EntityMapping>;
      readonly relationships: ImportSource<RelationshipMapping>;
    }
  | { readonly mode: 'B'; readonly edges: ImportSource<EdgeMapping> }
) & {
  readonly options: ValidateOptions;
  readonly metadata: WorldMetadata;
};

export interface BuiltWorld {
  readonly world: World;
  /** Row issues; only warnings remain when a world is built, plus errors for skipped rows. */
  readonly issues: readonly Issue[];
  readonly counts: ImportCounts;
  readonly summary: string;
  /** Graph integrity warnings (self-loop, duplicate relationship, isolated entity). */
  readonly warnings: readonly GraphWarning[];
}

/** Returned when no world is built. `issues` has the precise row and mapping issues. */
export interface BuildWorldFailure {
  readonly error: ValidationError;
  readonly issues: readonly Issue[];
  readonly counts: ImportCounts;
  readonly summary: string;
}

export function buildWorld(input: BuildWorldInput): Result<BuiltWorld, BuildWorldFailure> {
  const output =
    input.mode === 'A'
      ? validateModeA(input.entities, input.relationships, input.options)
      : validateModeB(input.edges, input.options);
  const { issues, counts, summary } = output;

  if (output.blocking) {
    const errors = issues.filter((i) => i.severity === 'error');
    return err({
      error: validation(
        errors.map((i) => ({
          field: i.row === 0 ? i.table : `${i.table}[row ${String(i.row)}]`,
          issue: i.code,
        })),
      ),
      issues,
      counts,
      summary,
    });
  }

  const { metadata } = input;
  const world: World = {
    id: metadata.id,
    name: metadata.name,
    ...(metadata.description === undefined ? {} : { description: metadata.description }),
    sourceLabel: metadata.sourceLabel,
    isSynthetic: metadata.isSynthetic,
    schemaVersion: 1,
    flowTypes: [...metadata.flowTypes],
    entities: output.entities,
    relationships: output.relationships,
    createdAt: metadata.createdAt,
    revision: metadata.revision,
  };

  const failed = (error: ValidationError): Result<never, BuildWorldFailure> =>
    err({
      error,
      issues,
      counts: { ...counts, entities: 0, relationships: 0 },
      summary: 'The world could not be built. Nothing was imported.',
    });
  const graph = buildGraph(world);
  if (!graph.ok) return failed(graph.error);
  const valid = validateNewWorld(world);
  if (!valid.ok) return failed(valid.error);

  return ok({ world, issues, counts, summary, warnings: graph.value.warnings });
}
