import { useEffect, useRef } from 'react';

/** Input types where typing characters is the point; a shortcut must not fire from them. */
const NON_TEXT_INPUT = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'image',
  'range',
  'color',
  'file',
]);
const EDITABLE_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);

/** True when the key event came from a control the user is typing into or choosing a value in. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUT.has(target.type);
  if (target.isContentEditable || target.closest('[contenteditable="true"], [contenteditable=""]'))
    return true;
  const role = target.getAttribute('role');
  return role !== null && EDITABLE_ROLES.has(role);
}

/**
 * Alt+Shift+R resets the shown scenario (R-6.6 AC2). `event.code` is used because Alt+Shift changes
 * `event.key` on some layouts and on macOS. Register it only from the view that is mounted; the
 * listener is removed on unmount, so the Lab and the Explorer never both hold one.
 */
export function useScenarioResetShortcut(enabled: boolean, onReset: () => void): void {
  const latest = useRef(onReset);
  useEffect(() => {
    latest.current = onReset;
  }, [onReset]);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey) return;
      if (!event.altKey || !event.shiftKey || event.code !== 'KeyR') return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [enabled]);
}
