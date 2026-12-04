import { useState } from 'react';
import { secondaryButtonClass } from '../public/FormField';

/** Copies `value` to the clipboard. Says so, or says that copying failed. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className={`${secondaryButtonClass} !px-2 !py-1 text-sm`}
        aria-label={label}
        onClick={() => {
          const clipboard = (navigator as { clipboard?: Clipboard }).clipboard;
          if (typeof clipboard?.writeText !== 'function') {
            setState('failed');
            return;
          }
          clipboard.writeText(value).then(
            () => {
              setState('copied');
            },
            () => {
              setState('failed');
            },
          );
        }}
      >
        Copy
      </button>
      <span role="status" className="text-sm">
        {state === 'copied'
          ? 'Copied'
          : state === 'failed'
            ? 'Copy failed. Select the text and copy it.'
            : ''}
      </span>
    </span>
  );
}
