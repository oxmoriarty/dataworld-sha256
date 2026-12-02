import { useId, type InputHTMLAttributes, type Ref } from 'react';

interface FormFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: string;
  error?: string | null;
  hint?: string;
  inputRef?: Ref<HTMLInputElement>;
}

export const inputClass =
  'block w-full rounded-md border border-border bg-surface px-3 py-2 text-fg disabled:opacity-60 aria-[invalid=true]:border-2 aria-[invalid=true]:border-fg';
export const buttonClass =
  'inline-flex items-center justify-center rounded-md bg-accent px-4 py-2 font-medium text-fg-inverse hover:bg-accent-hover disabled:opacity-60';
export const secondaryButtonClass =
  'inline-flex items-center justify-center rounded-md border border-border bg-surface px-4 py-2 font-medium text-fg disabled:opacity-60';

/** Label, input, optional hint and per-field error, tied together with aria-describedby. */
export function FormField({ label, error, hint, inputRef, ...input }: FormFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block font-medium">
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="text-sm text-fg-muted">
          {hint}
        </p>
      ) : null}
      <input
        {...input}
        id={id}
        ref={inputRef}
        className={inputClass}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy === '' ? undefined : describedBy}
      />
      {error ? (
        <p id={errorId} className="text-sm font-medium text-fg">
          <span aria-hidden="true">Error: </span>
          {error}
        </p>
      ) : null}
    </div>
  );
}
