import { type CategoryPaletteId, chartVariables } from '@expanses/core';

/**
 * The charts besides a category's own colour — the money flow's sources and parts, the trend bars, the Plan bar, the
 * goals' bars, passive income, an asset's value line, and the good, watch and bad of the gauge, net worth and payday
 * days (owner, 28 Nov 2026) — draw in the palette this device picked, through CSS custom properties.
 *
 * `tokens.css` holds iPhone colours' values, so the first frame is right before this runs; this sheet then holds the
 * chosen palette's, light and dark, and the system's appearance switches between them as it does every other token.
 * Written as a sheet rather than one element's style, so a change of appearance needs nothing of this code.
 */
const SHEET_ID = 'chart-colours';

const block = (vars: Record<string, string>) =>
  Object.entries(vars)
    .map(([name, value]) => `${name}:${value};`)
    .join('');

/** The sheet for a palette. `:root:root` outranks the tokens' own `:root`, whichever comes later on the page. */
export function chartStyleSheet(palette: CategoryPaletteId): string {
  const light = block(chartVariables({ palette, dark: false }));
  const dark = block(chartVariables({ palette, dark: true }));
  return `:root:root{${light}}@media (prefers-color-scheme: dark){:root:root{${dark}}}`;
}

/** Draws the charts in a palette from now on: the one sheet, written again. No page (a test) is nothing to do. */
export function applyChartColours(palette: CategoryPaletteId, doc: Document | undefined = globalThis.document): void {
  if (!doc?.head) return;
  let sheet = doc.getElementById(SHEET_ID);
  if (!sheet) {
    sheet = doc.createElement('style');
    sheet.id = SHEET_ID;
    doc.head.appendChild(sheet);
  }
  const text = chartStyleSheet(palette);
  if (sheet.textContent !== text) sheet.textContent = text;
}
