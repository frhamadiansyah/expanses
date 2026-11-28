import { type CategoryPaletteId, DEFAULT_CATEGORY_PALETTE, isCategoryPaletteId, type PaletteLook } from '@expanses/core';
import { useSyncExternalStore } from 'react';
import { applyChartColours } from './chart-colours';

/**
 * Which palette the categories are drawn in (Settings › Categories › Colours, owner 28 Nov 2026), and whether the page
 * is dark: what every category's automatic colour is worked out from (`categoryVisual`).
 *
 * The palette is a way of looking, not a fact about the money, so each device keeps its own in localStorage and it is
 * never synced — as Wallet's view and the Budget fold are. The dark side follows the system's appearance, exactly as
 * `tokens.css` does, so a colour drawn from here and a token beside it always switch together.
 */
export const CATEGORY_PALETTE_KEY = 'expanses.category-palette';

/** The palette this device keeps. Storage that cannot be read, or holds something else, reads as the default. */
export function readCategoryPalette(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): CategoryPaletteId {
  try {
    const raw = storage?.getItem(CATEGORY_PALETTE_KEY);
    return isCategoryPaletteId(raw) ? raw : DEFAULT_CATEGORY_PALETTE;
  } catch {
    return DEFAULT_CATEGORY_PALETTE;
  }
}

/** Remembers the palette; the default is remembered as nothing. Storage that refuses leaves it for this visit. */
export function writeCategoryPalette(id: CategoryPaletteId, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = globalThis.localStorage): void {
  try {
    if (id === DEFAULT_CATEGORY_PALETTE) storage?.removeItem(CATEGORY_PALETTE_KEY);
    else storage?.setItem(CATEGORY_PALETTE_KEY, id);
  } catch {
    /* Drawn in the new palette all the same; it is only not remembered. */
  }
}

const DARK = '(prefers-color-scheme: dark)';
const darkQuery = (): MediaQueryList | null => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(DARK) : null);

// One copy for the whole app, so a pick on the Colours page recolours every screen at once.
let current: PaletteLook | null = null;
let palette: CategoryPaletteId | null = null;
const listeners = new Set<() => void>();
const refresh = () => {
  const next: PaletteLook = { palette: (palette ??= readCategoryPalette()), dark: darkQuery()?.matches ?? false };
  if (!current || current.palette !== next.palette || current.dark !== next.dark) current = next;
  return current;
};
const notify = () => {
  refresh();
  applyChartColours(palette ?? readCategoryPalette());
  for (const listen of listeners) listen();
};
const onStorage = (event: StorageEvent) => {
  if (event.key !== CATEGORY_PALETTE_KEY && event.key !== null) return;
  palette = readCategoryPalette();
  notify();
};
let media: MediaQueryList | null = null;
const subscribe = (listen: () => void) => {
  if (listeners.size === 0 && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
    media = darkQuery();
    media?.addEventListener?.('change', notify);
  }
  listeners.add(listen);
  return () => {
    listeners.delete(listen);
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
      media?.removeEventListener?.('change', notify);
      media = null;
    }
  };
};

/**
 * The look categories are drawn in right now, for code that is not a component (`categoryMark`). A component reads
 * `useCategoryLook` instead, so it is drawn again when the look changes.
 */
export const currentCategoryLook = (): PaletteLook => (listeners.size > 0 && current ? current : refresh());

/** The look categories are drawn in, kept current as the palette or the system's appearance changes. */
export function useCategoryLook(): PaletteLook {
  return useSyncExternalStore(subscribe, currentCategoryLook, currentCategoryLook);
}

/** Draws every category in another palette, on this device, from now on. */
export function setCategoryPalette(id: CategoryPaletteId): void {
  palette = id;
  writeCategoryPalette(id);
  notify();
}

/**
 * Draws the charts in this device's palette from the start (`chart-colours.ts`), and again whenever another window of
 * the app picks one. Run once, as the app opens.
 */
export function startChartColours(): void {
  applyChartColours(palette ?? readCategoryPalette());
  if (typeof window === 'undefined') return;
  window.addEventListener('storage', (event) => {
    if (event.key !== CATEGORY_PALETTE_KEY && event.key !== null) return;
    applyChartColours(readCategoryPalette());
  });
}
