import { Info } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { Delimiter, ParseOptions } from '../../../adapters/csv/parseCsv';
import type { FileParseResult } from '../../../adapters/csv/parseInWorker';
import {
  EMPTY_EDGE_MAPPING,
  EMPTY_ENTITY_MAPPING,
  EMPTY_RELATIONSHIP_MAPPING,
  suggestEdgeMapping,
  suggestEntityMapping,
  suggestRelationshipMapping,
  validateEdgeMapping,
  validateEntityMapping,
  validateModeA,
  validateModeB,
  validateRelationshipMapping,
  type EdgeMapping,
  type EntityMapping,
  type ImportTable,
  type MappingIssue,
  type RelationshipMapping,
  type ValidationOutput,
} from '../../../core/ingest';
import type { World } from '../../../core/model/types';
import {
  commitImport,
  type CommitFailure,
  type ImportRequest,
} from '../../../services/importer/commitImport';
import type { WorldRepository } from '../../../services/repositories';
import { describeRetainResult } from '../../../services/storage/messages';
import type {
  RetainResult,
  SourceFileInput,
  SourceFileStore,
} from '../../../services/storage/types';
import { useConnectionGate } from '../../connectivityOnly';
import { Link } from '../../router/Link';
import { buttonClass, FormField, secondaryButtonClass } from '../../public/FormField';
import { fieldsFor, SLOT_TITLES, withField, type AnyMapping, type SlotId } from './fields';
import { ExportCsvButton } from './ExportCsvButton';
import { relationshipTypesOf, selectedFlowTypes, toggleDeselected } from './flowTypeSelection';
import {
  IMPORT_DRAFT_VERSION,
  isStorable,
  isTableStorable,
  readImportDraft,
  type ImportDraftData,
  type ImportDraftStore,
} from './importDraft';
import { IssueTable } from './IssueTable';
import { MappingEditor } from './MappingEditor';
import { PreviewPanel } from './PreviewPanel';

export type ParseFile = (file: Blob, options: ParseOptions) => Promise<FileParseResult>;

export interface ImportFlowProps {
  /** The user's world repository. Confirm is the only code path that writes to it. */
  repository: WorldRepository;
  /** The CSV parser. Production passes the module-worker adapter; tests pass a fake. */
  parseFile: ParseFile;
  /** Id for a new world. */
  newId?: () => string;
  onCommitted?: (world: World) => void;
  /**
   * Keeps the import in progress (parsed tables, mapping, choices) so a reload restores it.
   * Cleared on confirm and on cancel. Without it nothing is kept.
   */
  draftStore?: ImportDraftStore;
  /**
   * Original CSV retention (P16.11). Without it the "Keep a copy" option is shown off and disabled,
   * because no file is stored anywhere. With it the option is available (default off).
   */
  sourceFiles?: SourceFileStore;
  /** The repository writes to the user's account, so a created world is saved there. */
  savedToAccount?: boolean;
  /** The world is saved on this device and sent to the account later (sync stage 3). */
  savedOnDeviceToSync?: boolean;
}

type Mode = 'A' | 'B';

interface Slot {
  readonly fileName: string;
  /** Absent for a slot restored from the saved draft: only the parsed table was kept. */
  readonly file?: Blob;
  readonly header: boolean;
  readonly delimiter: Delimiter;
  readonly status: 'parsing' | 'ready' | 'error';
  readonly table?: ImportTable;
  readonly notes: readonly string[];
  readonly error?: string;
}

type Slots = Partial<Record<SlotId, Slot>>;

interface Mappings {
  readonly entities: EntityMapping;
  readonly relationships: RelationshipMapping;
  readonly edges: EdgeMapping;
}

const EMPTY_MAPPINGS: Mappings = {
  entities: EMPTY_ENTITY_MAPPING,
  relationships: EMPTY_RELATIONSHIP_MAPPING,
  edges: EMPTY_EDGE_MAPPING,
};

const DELIMITERS: readonly { value: Delimiter; label: string }[] = [
  { value: ',', label: 'Comma' },
  { value: ';', label: 'Semicolon' },
  { value: '\t', label: 'Tab' },
  { value: '|', label: 'Pipe' },
];

const MODE_SLOTS: Record<Mode, readonly SlotId[]> = {
  A: ['entities', 'relationships'],
  B: ['edges'],
};

const defaultNewId = (): string => crypto.randomUUID();

function parseNotes(result: Extract<FileParseResult, { ok: true }>): string[] {
  return [
    ...result.headerNotes.map((n) =>
      n.kind === 'blank'
        ? `Column ${String(n.column + 1)} has a blank header and is called ${n.name}.`
        : `Column ${String(n.column + 1)} repeats an earlier header and is called ${n.name}.`,
    ),
    ...result.errors.map((e) => `CSV row ${String(e.row)}: ${e.message}`),
  ];
}

function suggestionFor(slot: SlotId, headers: readonly string[]): AnyMapping {
  return slot === 'entities'
    ? suggestEntityMapping(headers)
    : slot === 'relationships'
      ? suggestRelationshipMapping(headers)
      : suggestEdgeMapping(headers);
}

function mappingIssues(
  slot: SlotId,
  mapping: AnyMapping,
  headers: readonly string[],
): MappingIssue[] {
  return slot === 'entities'
    ? validateEntityMapping(mapping as EntityMapping, headers)
    : slot === 'relationships'
      ? validateRelationshipMapping(mapping as RelationshipMapping, headers)
      : validateEdgeMapping(mapping as EdgeMapping, headers);
}

function describeFailure(failure: CommitFailure): string {
  return failure.kind === 'build'
    ? `${failure.failure.summary} The world was not created. Fix the issues below and try again.`
    : `${failure.error.message} The world was not created. Nothing was saved. You can try again.`;
}

export function ImportFlow({
  repository,
  parseFile,
  newId = defaultNewId,
  onCommitted,
  draftStore,
  sourceFiles,
  savedToAccount = false,
  savedOnDeviceToSync = false,
}: ImportFlowProps) {
  const uid = useId();
  const [mode, setMode] = useState<Mode>('A');
  const [slots, setSlots] = useState<Slots>({});
  const [mappings, setMappings] = useState<Mappings>(EMPTY_MAPPINGS);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [deselectedTypes, setDeselectedTypes] = useState<ReadonlySet<string>>(new Set());
  const [committing, setCommitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [created, setCreated] = useState<World | null>(null);
  const [keepOriginal, setKeepOriginal] = useState(false);
  // Keeping files uploads them to private storage, which needs the service (R-16.4).
  const keepGate = useConnectionGate('keepOriginalCsv');
  /** Outcome of keeping the original files after the world was created. `null` while none ran. */
  const [retention, setRetention] = useState<readonly RetainResult[] | 'saving' | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const busy = useRef(false);
  const requests = useRef<Partial<Record<SlotId, number>>>({});
  const [restored, setRestored] = useState(false);
  const [savedOnDevice, setSavedOnDevice] = useState(false);
  // True when a ready file is over the per-file storable limit, so the draft is not kept.
  const tooLargeToKeep = useMemo(
    () =>
      Object.values(slots).some(
        (s) => s.status === 'ready' && s.table !== undefined && !isTableStorable(s.table),
      ),
    [slots],
  );
  // Saves and clears run one after another, so a late save cannot bring back a cleared draft.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef<ImportDraftData | null>(null);
  const loaded = useRef(draftStore === undefined);
  const touched = useRef(false);

  const enqueue = (task: () => Promise<unknown>) => {
    queue.current = queue.current.then(task, task).catch(() => undefined);
  };
  const saveNow = (draft: ImportDraftData) => {
    pending.current = null;
    enqueue(() => draftStore?.save(draft) ?? Promise.resolve());
  };
  const clearDraft = () => {
    pending.current = null;
    enqueue(() => draftStore?.clear() ?? Promise.resolve());
  };

  // Restores the saved import once, unless the user has already started a new one.
  useEffect(() => {
    if (!draftStore) return;
    const alive = { current: true };
    void (async () => {
      const raw: unknown = await draftStore.load().catch(() => null);
      if (!alive.current) return;
      loaded.current = true;
      const draft = readImportDraft(raw);
      if (raw !== null && draft === null) {
        clearDraft();
        return;
      }
      if (!draft || touched.current) return;
      const restoredSlots: Slots = {};
      for (const [id, slot] of Object.entries(draft.slots) as [
        SlotId,
        (typeof draft.slots)[SlotId],
      ][]) {
        if (slot) restoredSlots[id] = { ...slot, status: 'ready' };
      }
      setMode(draft.mode);
      setSlots(restoredSlots);
      setMappings(draft.mappings);
      setSkipInvalid(draft.skipInvalid);
      setName(draft.name);
      setDescription(draft.description);
      setDeselectedTypes(new Set(draft.deselectedTypes));
      setRestored(true);
    })();
    return () => {
      alive.current = false;
    };
    // The store is read once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Writes the draft shortly after each change. A change that is still waiting is written when the
  // form goes away (for example when the user opens another page).
  useEffect(() => {
    if (!draftStore || !loaded.current || created !== null) return;
    const ready = Object.values(slots).some((s) => s.status === 'ready' && s.table);
    if (!ready) return;
    const tables: ImportDraftData['slots'] = {};
    for (const [id, s] of Object.entries(slots) as [SlotId, Slot][]) {
      if (s.status === 'ready' && s.table) {
        tables[id] = {
          fileName: s.fileName,
          header: s.header,
          delimiter: s.delimiter,
          notes: s.notes,
          table: s.table,
        };
      }
    }
    const draft: ImportDraftData = {
      version: IMPORT_DRAFT_VERSION,
      mode,
      slots: tables,
      mappings,
      skipInvalid,
      name,
      description,
      deselectedTypes: [...deselectedTypes],
    };
    if (!isStorable(draft)) {
      // Nothing is stored for input this large, and the earlier saved copy is removed so a reload
      // cannot bring back an older import.
      clearDraft();
      return;
    }
    pending.current = draft;
    const timer = setTimeout(() => {
      if (pending.current === draft) saveNow(draft);
    }, 250);
    return () => {
      clearTimeout(timer);
    };
    // `saveNow` only touches refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, slots, mappings, skipInvalid, name, description, deselectedTypes, created]);

  useEffect(
    () => () => {
      if (pending.current) saveNow(pending.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const activeSlots = MODE_SLOTS[mode];

  const loadFile = (
    slot: SlotId,
    file: Blob,
    fileName: string,
    header: boolean,
    delimiter: Delimiter,
  ) => {
    touched.current = true;
    const ticket = (requests.current[slot] ?? 0) + 1;
    requests.current[slot] = ticket;
    setFailure(null);
    setSlots((s) => ({
      ...s,
      [slot]: { fileName, file, header, delimiter, status: 'parsing', notes: [] },
    }));
    void (async () => {
      let result: FileParseResult;
      try {
        result = await parseFile(file, { header, delimiter });
      } catch {
        result = {
          ok: false,
          code: 'worker_failed',
          message: 'The file could not be read because of an unexpected error. Try another file.',
        };
      }
      if (requests.current[slot] !== ticket) return; // a newer choice replaced this one
      const base = { fileName, file, header, delimiter };
      setSlots((s) => ({
        ...s,
        [slot]: result.ok
          ? { ...base, status: 'ready', table: result.table, notes: parseNotes(result) }
          : { ...base, status: 'error', notes: [], error: result.message },
      }));
      // Mappings refer to column positions, so a new table starts unmapped.
      setMappings((m) => ({ ...m, [slot]: EMPTY_MAPPINGS[slot] }));
      // A different file has different types, so earlier flow type choices no longer apply.
      if (slot !== 'entities') setDeselectedTypes(new Set());
    })();
  };

  const onPick = (slot: SlotId) => (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const previous = slots[slot];
    loadFile(slot, file, file.name, previous?.header ?? true, previous?.delimiter ?? ',');
    event.target.value = '';
  };

  const reparse = (slot: SlotId, change: Partial<Pick<Slot, 'header' | 'delimiter'>>) => {
    const s = slots[slot];
    if (!s?.file) return;
    loadFile(slot, s.file, s.fileName, change.header ?? s.header, change.delimiter ?? s.delimiter);
  };

  const readySlots = activeSlots.map((id) => [id, slots[id]] as const);

  const entityTable = slots.entities?.table;
  const relationshipTable = slots.relationships?.table;
  const edgeTable = slots.edges?.table;

  const mapIssues = useMemo(() => {
    const checks: [SlotId, ImportTable | undefined][] =
      mode === 'A'
        ? [
            ['entities', entityTable],
            ['relationships', relationshipTable],
          ]
        : [['edges', edgeTable]];
    return checks.flatMap(([id, table]) =>
      table ? [{ slot: id, issues: mappingIssues(id, mappings[id], table.headers) }] : [],
    );
  }, [mode, entityTable, relationshipTable, edgeTable, mappings]);
  const mappingBlocked = mapIssues.some((m) => m.issues.length > 0);

  const output: ValidationOutput | null = useMemo(() => {
    if (mappingBlocked) return null;
    const options = { skipInvalid };
    if (mode === 'A') {
      if (!entityTable || !relationshipTable) return null;
      return validateModeA(
        { table: entityTable, mapping: mappings.entities },
        { table: relationshipTable, mapping: mappings.relationships },
        options,
      );
    }
    return edgeTable ? validateModeB({ table: edgeTable, mapping: mappings.edges }, options) : null;
  }, [mode, entityTable, relationshipTable, edgeTable, mappings, skipInvalid, mappingBlocked]);

  const availableTypes = useMemo(() => relationshipTypesOf(output), [output]);
  const parsedFlowTypes = selectedFlowTypes(availableTypes, deselectedTypes);
  const nameProblem = name.trim() === '' ? 'Enter a name for the world.' : null;
  const flowProblem =
    // A file without relationships has no types to choose from, so there is nothing to require.
    output !== null && !output.blocking && availableTypes.length > 0 && parsedFlowTypes.length === 0
      ? 'Select at least one flow type.'
      : null;
  const canConfirm =
    output !== null &&
    !output.blocking &&
    nameProblem === null &&
    flowProblem === null &&
    !committing &&
    created === null;

  const buildRequest = (): ImportRequest | null => {
    const metadata = {
      id: newId(),
      name: name.trim(),
      ...(description.trim() === '' ? {} : { description: description.trim() }),
      sourceLabel: 'CSV import',
      isSynthetic: false,
      flowTypes: parsedFlowTypes,
    };
    const options = { skipInvalid };
    if (mode === 'A') {
      const e = slots.entities?.table;
      const r = slots.relationships?.table;
      if (!e || !r) return null;
      return {
        mode: 'A',
        entities: { table: e, mapping: mappings.entities },
        relationships: { table: r, mapping: mappings.relationships },
        options,
        metadata,
      };
    }
    const t = slots.edges?.table;
    return t
      ? { mode: 'B', edges: { table: t, mapping: mappings.edges }, options, metadata }
      : null;
  };

  /** The files to keep, in slot order. A slot restored from a draft has no file. */
  const filesToKeep = (): SourceFileInput[] =>
    activeSlots.flatMap((id) => {
      const slot = slots[id];
      return slot?.status === 'ready' && slot.file
        ? [
            {
              role: id === 'edges' ? ('edge_list' as const) : id,
              name: slot.fileName,
              file: slot.file,
            },
          ]
        : [];
    });
  const originalsMissing = activeSlots.some((id) => {
    const slot = slots[id];
    return slot?.status === 'ready' && !slot.file;
  });

  const keepFiles = async (worldId: string, only?: readonly string[]) => {
    if (!sourceFiles) return;
    const inputs = filesToKeep().filter((f) => only === undefined || only.includes(f.name));
    setRetention('saving');
    try {
      setRetention(await sourceFiles.retain(worldId, inputs));
    } catch {
      setRetention(
        inputs.map((f) => ({
          status: 'failed' as const,
          name: f.name,
          cleaned: false,
          failure: {
            error: { kind: 'internal' as const, message: 'An unexpected error occurred.' },
            capacity: false,
            tooLarge: false,
          },
        })),
      );
    }
  };

  const confirm = async () => {
    if (busy.current || !canConfirm) return;
    const request = buildRequest();
    if (!request) return;
    busy.current = true;
    setCommitting(true);
    setFailure(null);
    try {
      const result = await commitImport(repository, request);
      if (result.ok) {
        clearDraft();
        let persistent = false;
        try {
          persistent = (await draftStore?.isPersistent()) ?? false;
        } catch {
          persistent = false;
        }
        setSavedOnDevice(persistent);
        setCreated(result.value.world);
        onCommitted?.(result.value.world);
        // The world exists now. Keeping the originals is a separate step whose failure never
        // undoes it (design 4.4: reserve, upload, mark uploaded).
        if (keepOriginal && !keepGate.blocked && sourceFiles) void keepFiles(result.value.world.id);
      } else {
        setFailure(describeFailure(result.error));
      }
    } catch {
      setFailure('The import failed unexpectedly. The world was not created. You can try again.');
    } finally {
      busy.current = false;
      setCommitting(false);
    }
  };

  /** Discards everything in progress, including the saved draft. No world was written. */
  const reset = () => {
    requests.current = {};
    touched.current = true;
    clearDraft();
    setRestored(false);
    setMode('A');
    setSlots({});
    setMappings(EMPTY_MAPPINGS);
    setSkipInvalid(false);
    setName('');
    setDescription('');
    setDeselectedTypes(new Set());
    setFailure(null);
    setCreated(null);
    setKeepOriginal(false);
    setRetention(null);
    setResetKey((k) => k + 1);
  };

  if (created) {
    return (
      <section aria-labelledby="import-done-title" className="space-y-3">
        <h2 id="import-done-title" className="text-lg font-semibold">
          World created
        </h2>
        <p role="status">
          The world &ldquo;{created.name}&rdquo; was created with {String(created.entities.length)}{' '}
          entities and {String(created.relationships.length)} relationships.
        </p>
        <p className="text-sm text-fg-muted">
          {savedToAccount
            ? 'It is saved to your account in the cloud. It is not kept on this device.'
            : savedOnDeviceToSync
              ? 'It is saved on this device and will sync to your account when you are online. Until it has synced it is not in your account.'
              : savedOnDevice
                ? 'It is saved on this device as a local draft. It is not saved to the cloud. Signing out removes it from this device unless you choose to keep your local data.'
                : 'It exists only in this browser session. It is not saved to your account or to this device yet, and it is lost when you reload the page or sign out.'}
        </p>
        {retention === null ? null : (
          <div role="status">
            {retention === 'saving' ? (
              <p>Keeping the original files in your account&hellip;</p>
            ) : null}
            {retention !== 'saving' && retention.length > 0 ? (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {retention.map((r, i) => (
                  <li key={`${r.name}-${String(i)}`}>{describeRetainResult(r)}</li>
                ))}
              </ul>
            ) : null}
          </div>
        )}
        {retention !== null &&
        retention !== 'saving' &&
        retention.some((r) => r.status === 'failed' || r.status === 'unmarked') ? (
          <div className="space-y-1">
            <p className="text-sm">The world was created. Only the kept copies are affected.</p>
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => {
                void keepFiles(
                  created.id,
                  retention.filter((r) => r.status === 'failed').map((r) => r.name),
                );
              }}
            >
              Try keeping the files again
            </button>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Link to="/app/explorer" className={buttonClass}>
            Open Explorer
          </Link>
          <button type="button" className={secondaryButtonClass} onClick={reset}>
            Import another world
          </button>
        </div>
        <ExportCsvButton world={created} />
      </section>
    );
  }

  return (
    <div className="space-y-6" key={resetKey}>
      {tooLargeToKeep ? (
        <p role="status" className="rounded-md border border-border p-3 text-sm">
          This import is too large to keep on this device. It will not be kept if you reload the
          page.
        </p>
      ) : null}
      {restored ? (
        <p role="status" className="rounded-md border border-border p-3 text-sm">
          Your import in progress was restored from this device. The original files were not kept,
          so choose a file again only if you want to change how it is read. The stored copy holds
          the table contents unencrypted on this device and is removed when you use Clear local
          data.
        </p>
      ) : null}
      <fieldset className="space-y-2">
        <legend className="font-medium">Import mode</legend>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name={`${uid}-mode`}
            checked={mode === 'A'}
            onChange={() => {
              setMode('A');
            }}
          />
          <span>
            <span className="font-medium">Mode A: entities and relationships</span>
            <span className="block text-sm text-fg-muted">
              Two files: one table of entities and one table of relationships between them.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name={`${uid}-mode`}
            checked={mode === 'B'}
            onChange={() => {
              setMode('B');
            }}
          />
          <span>
            <span className="font-medium">Mode B: one edge list</span>
            <span className="block text-sm text-fg-muted">
              One file where each row is a relationship. Entities come from the source and
              destination columns.
            </span>
          </span>
        </label>
      </fieldset>

      {activeSlots.map((id) => {
        const slot = slots[id];
        return (
          <section key={id} aria-label={SLOT_TITLES[id]} className="space-y-3">
            <h2 className="text-lg font-semibold">{SLOT_TITLES[id]}</h2>
            <div className="space-y-1">
              <label htmlFor={`${uid}-${id}-file`} className="block font-medium">
                {`${SLOT_TITLES[id]} (CSV)`}
              </label>
              <input
                id={`${uid}-${id}-file`}
                type="file"
                accept=".csv,text/csv,text/plain"
                onChange={onPick(id)}
              />
              {slot ? <p className="text-sm text-fg-muted">Selected: {slot.fileName}</p> : null}
            </div>
            {slot ? (
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={slot.header}
                    disabled={!slot.file}
                    onChange={(event) => {
                      reparse(id, { header: event.target.checked });
                    }}
                  />
                  <span>First row is a header</span>
                </label>
                <label className="inline-flex items-center gap-2">
                  <span>Delimiter</span>
                  <select
                    className="rounded-md border border-border bg-surface px-2 py-1"
                    value={slot.delimiter}
                    disabled={!slot.file}
                    onChange={(event) => {
                      reparse(id, { delimiter: event.target.value as Delimiter });
                    }}
                  >
                    {DELIMITERS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}
            {slot?.status === 'parsing' ? <p role="status">Reading {slot.fileName}</p> : null}
            {slot?.status === 'error' ? (
              <div role="alert" className="space-y-1 rounded-md border-2 border-fg p-3">
                <p className="font-medium">This file could not be imported.</p>
                <p>{slot.error}</p>
                <p className="text-sm">
                  Choose another file with the file picker above. Nothing was imported.
                </p>
              </div>
            ) : null}
            {slot?.status === 'ready' && slot.table ? (
              <>
                {slot.notes.length > 0 ? (
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    {slot.notes.map((n, i) => (
                      <li key={i}>{n}</li>
                    ))}
                  </ul>
                ) : null}
                <MappingEditor
                  title={`Map ${SLOT_TITLES[id].toLowerCase()} columns`}
                  headers={slot.table.headers}
                  fields={fieldsFor(id)}
                  mapping={mappings[id]}
                  suggestion={suggestionFor(id, slot.table.headers)}
                  onField={(key, column) => {
                    setMappings((m) => ({ ...m, [id]: withField(m[id], key, column) }));
                  }}
                  onAttributes={(attributes) => {
                    setMappings((m) => ({ ...m, [id]: { ...m[id], attributes } }));
                  }}
                  onApplySuggestions={() => {
                    setMappings((m) => ({
                      ...m,
                      [id]: {
                        ...suggestionFor(id, slot.table?.headers ?? []),
                        attributes: m[id].attributes,
                      } as AnyMapping,
                    }));
                  }}
                />
                {mapIssues
                  .find((m) => m.slot === id)
                  ?.issues.map((issue) => (
                    <p key={issue.code} role="alert" className="font-medium">
                      <span aria-hidden="true">Error: </span>
                      {issue.message}
                    </p>
                  ))}
              </>
            ) : null}
          </section>
        );
      })}

      {output ? (
        <>
          <PreviewPanel
            output={output}
            tables={readySlots.flatMap(([id, s]) =>
              s?.table ? [{ title: SLOT_TITLES[id], table: s.table }] : [],
            )}
          />
          <section aria-labelledby="import-issues-title" className="space-y-2">
            <h2 id="import-issues-title" className="text-lg font-semibold">
              Validation issues
            </h2>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={skipInvalid}
                onChange={(event) => {
                  setSkipInvalid(event.target.checked);
                }}
              />
              <span>Skip invalid rows instead of blocking the import</span>
            </label>
            {output.blocking ? (
              <p role="alert" className="font-medium">
                Import is blocked until the errors are fixed or invalid rows are skipped.
              </p>
            ) : null}
            <IssueTable issues={output.issues} />
          </section>
        </>
      ) : null}

      <section aria-labelledby="import-confirm-title" className="space-y-3">
        <h2 id="import-confirm-title" className="text-lg font-semibold">
          Create the world
        </h2>
        <FormField
          label="World name"
          name="worldName"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
          required
          disabled={committing}
        />
        <FormField
          label="Description (optional)"
          name="worldDescription"
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
          disabled={committing}
        />
        <fieldset className="space-y-1" disabled={committing}>
          <legend className="font-medium">Flow types</legend>
          <p className="text-sm text-fg-muted">
            Every relationship type in the file is selected. Clear any type that should not carry
            flow.
          </p>
          {availableTypes.length === 0 ? (
            <p className="text-sm text-fg-muted">
              Flow types appear here once the files are mapped and valid.
            </p>
          ) : (
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {availableTypes.map((type) => (
                <li key={type}>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={!deselectedTypes.has(type)}
                      onChange={() => {
                        setDeselectedTypes((d) => toggleDeselected(d, type));
                      }}
                    />
                    <span>{type}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {flowProblem ? (
            <p role="alert" className="text-sm font-medium">
              {flowProblem}
            </p>
          ) : null}
        </fieldset>
        <div className="space-y-1">
          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={
                sourceFiles !== undefined && keepOriginal && !originalsMissing && !keepGate.blocked
              }
              disabled={sourceFiles === undefined || originalsMissing || keepGate.blocked}
              {...keepGate.describedBy}
              onChange={(event) => {
                setKeepOriginal(event.target.checked);
              }}
            />
            <span>Keep a copy of the original CSV file(s) in my account</span>
          </label>
          <p className="flex items-start gap-1 text-sm text-fg-muted">
            <Info aria-hidden="true" size={16} className="mt-0.5 shrink-0" />
            <span id={keepGate.noteId ?? undefined}>
              {keepGate.reason ??
                (sourceFiles === undefined
                  ? 'Off, and not available yet. Original files are not stored anywhere in this version.'
                  : originalsMissing
                    ? 'The original files are not available after a reload. Choose the files again to keep them.'
                    : 'Off by default. A kept file is stored privately in your account, once per world, and you can delete it later. Each file can be at most 10 MB, a technical safeguard.')}
            </span>
          </p>
        </div>
        <div role="alert">{failure ? <p className="font-medium">{failure}</p> : null}</div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={buttonClass}
            disabled={!canConfirm}
            aria-busy={committing}
            onClick={() => void confirm()}
          >
            {committing ? 'Creating world' : 'Confirm import'}
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={reset}
            disabled={committing}
          >
            Cancel import
          </button>
        </div>
        {!canConfirm && !committing ? (
          <p className="text-sm text-fg-muted">
            {output === null
              ? mappingBlocked
                ? 'Confirm is off until every required field is mapped to its own column.'
                : 'Confirm is off until the files are chosen and read.'
              : (nameProblem ?? flowProblem ?? 'Confirm is off while the import is blocked.')}
          </p>
        ) : null}
      </section>
    </div>
  );
}
