/**
 * The palettes a top-level category takes its colour from (owner, 28 Nov 2026): one colour per category, the same on
 * its icon, the Expense ring and its list, the Budget boxes and the money flow. Which palette is a choice each device
 * makes for itself in Settings › Categories › Colours; a category given its own colour by hand keeps it whatever the
 * palette.
 *
 * Every palette is seventeen colours handed out to the built-in spending categories in one fixed order — the order they
 * are usually largest in — so the first, most distinct colours go to the slices a month's ring shows most.
 */

export type CategoryPaletteId = 'iphone' | 'balanced' | 'soft' | 'nusantara';

export const DEFAULT_CATEGORY_PALETTE: CategoryPaletteId = 'iphone';

/** The built-in spending categories in the order a palette's colours go to them: usually biggest first. */
export const PALETTE_KEY_ORDER: readonly string[] = [
  'food_beverage',
  'education',
  'household',
  'transportation',
  'utilities',
  'entertainment',
  'shopping',
  'health_care',
  'protection',
  'personal_care',
  'gift_giving',
  'government_taxes',
  'donation',
  'travel',
  'property',
  'miscellaneous',
  'business',
];

export interface CategoryPalette {
  id: CategoryPaletteId;
  name: string;
  /** A few words on how it looks, written beside its name. */
  description: string;
  /** Seventeen colours in `PALETTE_KEY_ORDER`, for a light page. */
  light: readonly string[];
  /** The same seventeen, lifted for a dark page. */
  dark: readonly string[];
}

const hexToRgb = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgbToHex = (rgb: readonly number[]): string => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;

/**
 * A colour as it is drawn on a dark page: one that is dark itself (perceived lightness under a half) is lightened
 * toward white — the darker, the more, never past 55 % — so it still reads on black. A light colour stays as it is.
 */
export function liftForDark(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const lightness = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lightness >= 0.5) return hex.toLowerCase();
  const k = Math.min(0.55, (0.55 - lightness) * 1.1 + 0.1);
  return rgbToHex([r, g, b].map((c) => c + (255 - c) * k));
}

/** iOS's own dark-ground versions of its system colours; the iPhone palette's other colours lift like any other. */
const IOS_DARK: Readonly<Record<string, string>> = {
  '#ff3b30': '#ff453a',
  '#ff9500': '#ff9f0a',
  '#34c759': '#30d158',
  '#00c7be': '#63e6e2',
  '#32ade6': '#64d2ff',
  '#007aff': '#0a84ff',
  '#5856d6': '#5e5ce6',
  '#af52de': '#bf5af2',
  '#ff5fa2': '#ff6fae',
  '#a2845e': '#ac8e68',
  '#8e8e93': '#98989d',
  '#ffcc00': '#ffd60a',
  '#30b0c7': '#40c8e0',
};

const palette = (id: CategoryPaletteId, name: string, description: string, light: readonly string[], dark: (hex: string) => string = liftForDark): CategoryPalette => ({
  id,
  name,
  description,
  light,
  dark: light.map(dark),
});

export const CATEGORY_PALETTES: readonly CategoryPalette[] = [
  palette(
    'iphone',
    'iPhone colours',
    'clean, matches the phone',
    ['#ff3b30', '#ff9500', '#34c759', '#00c7be', '#32ade6', '#007aff', '#5856d6', '#af52de', '#ff5fa2', '#a2845e', '#8e8e93', '#ffcc00', '#30b0c7', '#ff6f61', '#a4d65e', '#b19cd9', '#5f6b7a'],
    (hex) => IOS_DARK[hex] ?? liftForDark(hex),
  ),
  palette('balanced', 'Balanced', 'classic chart colours, even', [
    '#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#76b7b2', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac', '#a0cbe8', '#ffbe7d', '#8cd17d', '#499894', '#86bcb6', '#d37295', '#79706e',
  ]),
  palette('soft', 'Soft', "light, today's flow chart", [
    '#ff8a1a', '#ff6090', '#ff9ec8', '#5a5ae6', '#96c8f0', '#94a647', '#c98a5a', '#b07cf0', '#22c3c3', '#c04ac0', '#2b8ae6', '#7b61ff', '#3fa7d6', '#f6a83a', '#9aa0a6', '#e8590c', '#00a5a0',
  ]),
  palette('nusantara', 'Nusantara', 'calm, batik and earth', [
    // Blue first (owner, 28 Nov 2026, B2+): navy, light sky, teal and pale slate lead; steel and slate gave way to the two light blues.
    '#283f7a', '#7fb3d5', '#1f6f8b', '#9fb0c8', '#d9a441', '#2e8b72', '#c0623b', '#6b4c8a', '#5f7a3a', '#8b3a3a', '#c9a227', '#b5838d', '#9c6b3f', '#4a5d23', '#a0522d', '#7d5a50', '#7a7a7a',
  ]),
];

export const isCategoryPaletteId = (value: unknown): value is CategoryPaletteId => CATEGORY_PALETTES.some((p) => p.id === value);

/** A palette by its id; anything unknown is the default. */
export function categoryPalette(id: string | null | undefined): CategoryPalette {
  return CATEGORY_PALETTES.find((p) => p.id === id) ?? CATEGORY_PALETTES[0]!;
}

/** Which palette, and whether the page is dark: everything a category's automatic colour depends on. */
export interface PaletteLook {
  palette: CategoryPaletteId;
  dark: boolean;
}

export const DEFAULT_PALETTE_LOOK: PaletteLook = { palette: DEFAULT_CATEGORY_PALETTE, dark: false };

/** The colours a look draws in: the palette's light or dark seventeen. */
export const paletteColours = (look: PaletteLook): readonly string[] => {
  const chosen = categoryPalette(look.palette);
  return look.dark ? chosen.dark : chosen.light;
};

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * The palette's colour for a top-level category: a built-in spending category by its place in `PALETTE_KEY_ORDER`;
 * any other — one the owner made (no key, so by its id), or a built-in key the order does not list — by a stable hash
 * into the palette, so it is the same colour every time on every screen. Null for neither.
 */
export function paletteColourFor(rootKey: string | null | undefined, rootId: string | null | undefined, look: PaletteLook = DEFAULT_PALETTE_LOOK): string | null {
  const colours = paletteColours(look);
  const at = rootKey ? PALETTE_KEY_ORDER.indexOf(rootKey) : -1;
  if (at >= 0) return colours[at]!;
  const seed = rootKey ?? rootId;
  return seed ? colours[hash(seed) % colours.length]! : null;
}
