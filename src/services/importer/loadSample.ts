/**
 * Loads the synthetic sample world through the same path as a user import (R-2.7 AC6, R-2.8).
 * The two CSV files are fetched on demand from same-origin static files, read by the same CSV
 * parser as user files, mapped with the importer's header suggestions (plus the `data_label`
 * column as an attribute), validated, and stored with `commitImport`. No entity is built here.
 * Only protected code calls this, so the sample files are requested after authentication.
 */
import type { Delimiter } from '../../adapters/csv/parseCsv';
import type { FileParseResult } from '../../adapters/csv/parseInWorker';
import {
  suggestEntityMapping,
  suggestRelationshipMapping,
  validateEntityMapping,
  validateModeA,
  validateRelationshipMapping,
  type ImportTable,
} from '../../core/ingest';
import type { World } from '../../core/model/types';
import { err, ok, type Result } from '../../core/result';
import type { WorldRepository } from '../repositories';
import { commitImport, type ImportMetadata } from './commitImport';

/** Display name of the sample world. */
export const SAMPLE_WORLD_NAME = 'Synthetic demo data: smartphone supply chain';
/** `sourceLabel` of a world created by the sample loader. The sample badge keys on this. */
export const SAMPLE_SOURCE_LABEL = 'Sample';

export type SampleFetch = (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'text'>>;
export type SampleParse = (
  file: Blob,
  options: { header: boolean; delimiter: Delimiter },
) => Promise<FileParseResult>;

export interface LoadSampleDeps {
  repository: WorldRepository;
  parseFile: SampleParse;
  /** Defaults to `fetch`. Tests pass a double. */
  fetchFile?: SampleFetch;
  /** Base path of the app, ending in a slash. Defaults to `import.meta.env.BASE_URL`. */
  baseUrl?: string;
  newId: () => string;
}

export type LoadSampleResult = Result<World, string>;

const fail = (message: string): LoadSampleResult =>
  err(`${message} The sample world was not created. You can try again.`);

async function readTable(
  name: string,
  deps: Required<Pick<LoadSampleDeps, 'parseFile' | 'fetchFile' | 'baseUrl'>>,
): Promise<Result<ImportTable, string>> {
  let text: string;
  try {
    const response = await deps.fetchFile(`${deps.baseUrl}samples/${name}.csv`);
    if (!response.ok) return err(`The sample file ${name}.csv could not be loaded.`);
    text = await response.text();
  } catch {
    return err(`The sample file ${name}.csv could not be loaded. Check your connection.`);
  }
  // A single-page app host answers a missing file with HTML.
  if (text.trim() === '' || /^\s*</.test(text)) {
    return err(`The sample file ${name}.csv is not available.`);
  }
  let parsed: FileParseResult;
  try {
    parsed = await deps.parseFile(new Blob([text], { type: 'text/csv' }), {
      header: true,
      delimiter: ',',
    });
  } catch {
    return err(`The sample file ${name}.csv could not be read.`);
  }
  return parsed.ok ? ok(parsed.table) : err(parsed.message);
}

/** Header-suggested mapping with every column that is not a core field kept as an attribute. */
function withAttributes<M extends { readonly attributes: readonly number[] }>(
  suggestion: M,
  columns: number,
): M {
  const used = new Set<number>();
  for (const value of Object.values(suggestion) as unknown[]) {
    if (typeof value === 'number') used.add(value);
  }
  const attributes = Array.from({ length: columns }, (_, i) => i).filter((i) => !used.has(i));
  return { ...suggestion, attributes };
}

export async function loadSample(deps: LoadSampleDeps): Promise<LoadSampleResult> {
  const resolved = {
    parseFile: deps.parseFile,
    fetchFile: deps.fetchFile ?? ((url: string) => fetch(url, { credentials: 'same-origin' })),
    baseUrl: deps.baseUrl ?? import.meta.env.BASE_URL,
  };
  const entities = await readTable('entities', resolved);
  if (!entities.ok) return fail(entities.error);
  const relationships = await readTable('relationships', resolved);
  if (!relationships.ok) return fail(relationships.error);

  const entityMapping = withAttributes(
    suggestEntityMapping(entities.value.headers),
    entities.value.headers.length,
  );
  const relationshipMapping = withAttributes(
    suggestRelationshipMapping(relationships.value.headers),
    relationships.value.headers.length,
  );
  const mappingIssues = [
    ...validateEntityMapping(entityMapping, entities.value.headers),
    ...validateRelationshipMapping(relationshipMapping, relationships.value.headers),
  ];
  if (mappingIssues.length > 0) return fail('The sample files do not have the expected columns.');

  const entitySource = { table: entities.value, mapping: entityMapping };
  const relationshipSource = { table: relationships.value, mapping: relationshipMapping };
  const options = { skipInvalid: false };
  if (validateModeA(entitySource, relationshipSource, options).blocking) {
    return fail('The sample files did not pass validation.');
  }

  const metadata: ImportMetadata = {
    id: deps.newId(),
    name: SAMPLE_WORLD_NAME,
    description: 'Synthetic demo data. Fictional entities, not real operations.',
    sourceLabel: SAMPLE_SOURCE_LABEL,
    isSynthetic: true,
    // Every sample relationship type moves goods or parts downstream (R-3.4).
    flowTypes: ['supplies', 'manufactures', 'assembles', 'stores', 'distributes', 'delivers'],
  };
  const committed = await commitImport(deps.repository, {
    mode: 'A',
    entities: entitySource,
    relationships: relationshipSource,
    options,
    metadata,
  });
  if (!committed.ok) {
    return fail(
      committed.error.kind === 'build'
        ? committed.error.failure.summary
        : committed.error.error.message,
    );
  }
  return ok(committed.value.world);
}
