import { useEffect, useId, useRef, useState } from 'react';

const SHORTCUTS: readonly (readonly [string, string])[] = [
  ['Tab', 'Move focus to the next entity. Shift+Tab moves back.'],
  ['Enter or Space', 'Select the focused entity and highlight its neighbours.'],
  ['Escape', 'Clear the selection, or close this help.'],
  ['Pointer drag', 'Drag a node to move it, or drag the background to pan.'],
  ['Zoom controls', 'Use the zoom in, zoom out and fit view buttons, or the mouse wheel.'],
];

/** A disclosure button with a keyboard shortcut list. It does not trap focus. */
export function ExplorerHelp() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Marked as handled so the canvas does not also clear the selection.
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    // Capture phase, so this runs before the canvas Escape listener on the document.
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div className="relative">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          setOpen((o) => !o);
        }}
        className="rounded-md border border-border px-3 py-1 text-sm"
      >
        Keyboard help
      </button>
      {open && (
        <div
          id={id}
          role="group"
          aria-label="Keyboard and pointer help"
          className="absolute z-10 mt-1 w-80 rounded-md border border-border bg-surface p-3 text-sm shadow-md"
        >
          <dl className="space-y-2">
            {SHORTCUTS.map(([keys, what]) => (
              <div key={keys}>
                <dt className="font-medium">{keys}</dt>
                <dd className="text-fg-muted">{what}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
