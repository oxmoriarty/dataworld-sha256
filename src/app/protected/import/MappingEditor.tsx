import { useId } from 'react';
import { columnName } from '../../../core/ingest';
import { secondaryButtonClass } from '../../public/FormField';
import { fieldValue, mappedColumns, type AnyMapping, type FieldDef } from './fields';

interface MappingEditorProps {
  title: string;
  headers: readonly string[];
  fields: readonly FieldDef[];
  mapping: AnyMapping;
  suggestion: AnyMapping;
  onField: (key: string, column: number | null) => void;
  onAttributes: (attributes: readonly number[]) => void;
  onApplySuggestions: () => void;
}

const selectClass =
  'block w-full rounded-md border border-border bg-surface px-3 py-2 text-fg disabled:opacity-60';

/** Per-field column selects with visible suggestions, plus attribute column checkboxes. */
export function MappingEditor({
  title,
  headers,
  fields,
  mapping,
  suggestion,
  onField,
  onAttributes,
  onApplySuggestions,
}: MappingEditorProps) {
  const id = useId();
  const taken = mappedColumns(mapping, fields);
  const hasSuggestions = fields.some((f) => fieldValue(suggestion, f.key) !== null);
  const changes = fields.some((f) => fieldValue(suggestion, f.key) !== fieldValue(mapping, f.key));

  return (
    <fieldset className="space-y-3 rounded-md border border-border p-4">
      <legend className="px-1 font-medium">{title}</legend>
      <p className="text-sm text-fg-muted">
        Choose the column for each field. Suggestions come from the column names and are applied
        only when you choose to.
      </p>
      <div>
        <button
          type="button"
          className={secondaryButtonClass}
          onClick={onApplySuggestions}
          disabled={!hasSuggestions || !changes}
        >
          Use suggested mapping
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((field) => {
          const selectId = `${id}-${field.key}`;
          const suggested = fieldValue(suggestion, field.key);
          const current = fieldValue(mapping, field.key);
          return (
            <div key={field.key} className="space-y-1">
              <label htmlFor={selectId} className="block font-medium">
                {field.label}
                {field.required ? ' (required)' : ' (optional)'}
              </label>
              <select
                id={selectId}
                className={selectClass}
                value={current === null ? '' : String(current)}
                onChange={(event) => {
                  const v = event.target.value;
                  onField(field.key, v === '' ? null : Number(v));
                }}
              >
                <option value="">Not mapped</option>
                {headers.map((_, i) => (
                  <option key={i} value={String(i)}>
                    {columnName(headers, i)}
                  </option>
                ))}
              </select>
              {suggested !== null ? (
                <p className="text-sm text-fg-muted">
                  {suggested === current ? 'Suggested and selected: ' : 'Suggested column: '}
                  {columnName(headers, suggested)}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      <fieldset className="space-y-1">
        <legend className="font-medium">Attribute columns</legend>
        <p className="text-sm text-fg-muted">
          Other columns kept as attributes. A column mapped to a field above cannot also be an
          attribute.
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {headers.map((_, i) => {
            const isField = taken.has(i);
            const checked = mapping.attributes.includes(i);
            return (
              <label key={i} className="inline-flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={isField}
                  onChange={(event) => {
                    onAttributes(
                      event.target.checked
                        ? [...mapping.attributes, i].sort((a, b) => a - b)
                        : mapping.attributes.filter((a) => a !== i),
                    );
                  }}
                />
                <span>{columnName(headers, i)}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
    </fieldset>
  );
}
