/**
 * Selects the whole figure of a field just focused, so typing replaces it. A plain `select()` on focus does not hold
 * on iOS: WebKit places its own caret after the focus event, at the start of a right-aligned figure, and the digits
 * typed went in front of the old ones (owner, 26 Nov 2026). Selecting again after that frame keeps the whole figure
 * selected, as on a desktop.
 */
export function selectFigure(input: HTMLInputElement): void {
  const first = input.value;
  const all = () => {
    // Once a key has gone in, the selection is the typist's: never select again over what was typed.
    if (document.activeElement !== input || input.value !== first) return;
    try {
      input.setSelectionRange(0, input.value.length);
    } catch {
      input.select();
    }
  };
  input.select();
  requestAnimationFrame(all);
  window.setTimeout(all, 50);
}
