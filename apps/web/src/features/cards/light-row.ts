import { useEffect } from 'react';

/** How long a row asked for stays lit. */
export const LIT_MS = 1500;

/**
 * Scrolls the row holding the field `fieldId` into the middle of the screen and lights it (`data-lit`) for a moment,
 * then clears it. Returns the way to stop early; false when the field is not on the page yet.
 */
export function lightRow(fieldId: string, root: Document = document, ms = LIT_MS): (() => void) | false {
  const row = root.getElementById(fieldId)?.closest<HTMLElement>('[data-text-row]');
  if (!row) return false;
  row.scrollIntoView?.({ block: 'center' });
  row.setAttribute('data-lit', 'true');
  const timer = window.setTimeout(() => row.removeAttribute('data-lit'), ms);
  return () => {
    window.clearTimeout(timer);
    row.removeAttribute('data-lit');
  };
}

/** Lights the row of `fieldId` once the page behind it is ready, when the address asked for it. */
export function useLightRow(fieldId: string, wanted: boolean, ready: boolean) {
  useEffect(() => {
    if (!wanted || !ready) return;
    const stop = lightRow(fieldId);
    return stop || undefined;
  }, [fieldId, wanted, ready]);
}
