import { useId, useState, type ReactNode } from 'react';

interface GlossaryTermProps {
  /** The text shown. Defaults to the term itself. */
  readonly children?: ReactNode;
  readonly term: string;
  readonly explanation: string;
  /** Prefix for `<prefix>-label` and `<prefix>-tooltip` test ids. */
  readonly testIdPrefix?: string;
}

/** A term with a one-line explanation that shows on hover and keyboard focus and is announced. */
export function GlossaryTerm({ children, term, explanation, testIdPrefix }: GlossaryTermProps) {
  const id = useId();
  // Escape hides the tooltip without moving focus (WCAG 1.4.13); leaving the label shows it again.
  const [dismissed, setDismissed] = useState(false);
  return (
    <span
      className="group relative inline-block"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setDismissed(true);
      }}
      onMouseLeave={() => {
        setDismissed(false);
      }}
      onBlur={() => {
        setDismissed(false);
      }}
    >
      <span
        tabIndex={0}
        aria-describedby={id}
        className="cursor-help underline decoration-dotted underline-offset-2"
        data-testid={testIdPrefix ? `${testIdPrefix}-label` : undefined}
        data-term={term}
      >
        {children ?? term}
      </span>
      <span
        id={id}
        role="tooltip"
        data-testid={testIdPrefix ? `${testIdPrefix}-tooltip` : undefined}
        data-dismissed={dismissed}
        className="invisible data-[dismissed=true]:!invisible absolute left-0 top-full z-10 mt-1 w-64 rounded border border-border bg-bg p-2 text-xs font-normal text-fg shadow group-focus-within:visible group-hover:visible print:hidden"
      >
        {explanation}
      </span>
    </span>
  );
}
