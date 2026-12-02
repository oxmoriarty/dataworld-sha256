import { columnName, type ImportTable, type ValidationOutput } from '../../../core/ingest';

export const PREVIEW_ROWS = 20;

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-border px-3 py-2">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="text-lg font-semibold">{String(value)}</dd>
    </div>
  );
}

function distinctTypes(output: ValidationOutput): {
  entityTypes: number;
  relationshipTypes: number;
} {
  return {
    entityTypes: new Set(output.entities.map((e) => e.type)).size,
    relationshipTypes: new Set(output.relationships.map((r) => r.type)).size,
  };
}

function RowsPreview({ title, table }: { title: string; table: ImportTable }) {
  const rows = table.rows.slice(0, PREVIEW_ROWS);
  return (
    <div className="space-y-1">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="pb-2 text-left font-medium">
            {title}: first {String(rows.length)} of {String(table.rows.length)} data rows
          </caption>
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className="px-2 py-1">
                CSV row
              </th>
              {table.headers.map((_, i) => (
                <th key={i} scope="col" className="px-2 py-1">
                  {columnName(table.headers, i)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.row} className="border-b border-border">
                <td className="px-2 py-1">{String(row.row)}</td>
                {table.headers.map((_, i) => (
                  <td key={i} className="px-2 py-1">
                    {row.cells[i] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Counts come straight from the validation engine; nothing here is computed separately. */
export function PreviewPanel({
  output,
  tables,
}: {
  output: ValidationOutput;
  tables: readonly { title: string; table: ImportTable }[];
}) {
  const { counts } = output;
  const types = distinctTypes(output);
  return (
    <section aria-labelledby="import-preview-title" className="space-y-3">
      <h2 id="import-preview-title" className="text-lg font-semibold">
        Preview
      </h2>
      <p className="rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">
        This is a preview. No world has been created yet. Nothing is stored until you confirm.
      </p>
      <p>{output.summary}</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Import counts">
        <Count label="Entities accepted" value={counts.entities} />
        <Count label="Relationships accepted" value={counts.relationships} />
        <Count label="Entity types" value={types.entityTypes} />
        <Count label="Relationship types" value={types.relationshipTypes} />
        <Count label="Rows skipped" value={counts.skippedRows} />
        <Count label="Rows merged" value={counts.mergedRows} />
        <Count label="Errors" value={counts.errors} />
        <Count label="Warnings" value={counts.warnings} />
      </dl>
      {tables.map((t) => (
        <RowsPreview key={t.title} title={t.title} table={t.table} />
      ))}
    </section>
  );
}
