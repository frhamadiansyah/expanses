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
  /** The palette's colours for every other chart (owner, 28 Nov 2026): light, and lifted for a dark page as `dark` is. */
  chart: { light: ChartRoles; dark: ChartRoles };
  /** Which of `light` are greys: grey reads as "the smaller ones", so a colour handed out by order skips them. */
  greys: readonly string[];
}

/**
 * What a chart draws besides a category, each in the chosen palette's own shade (owner, 28 Nov 2026, mockup
 * 2026-11-28-all-charts-palette): the money flow's income sources, its three parts and its Savings, Investments, trip
 * and over bars (the same three parts on every Essential · Lifestyle · Debts & savings bar); the main colour of the
 * Cashflow trend bars, Budget's Flexible budget and an asset's value line, with its lighter partner for Fixed budget;
 * the goals' colour (their bars and Plan's Goal funding); passive income's bars; and the three meaning colours — good,
 * watch, bad — of the gauge, the net worth line, the payday days and the health ratios.
 */
export interface ChartRoles {
  /** The money flow's income sources in order, the biggest first: five. */
  sources: readonly string[];
  essential: string;
  lifestyle: string;
  /** Debts & savings. */
  debts: string;
  /** An event's spending, taken off the income first. */
  trip: string;
  savings: string;
  investments: string;
  /** What was spent past the income. */
  over: string;
  main: string;
  mainLight: string;
  goal: string;
  /** Passive income. */
  income: string;
  good: string;
  warn: string;
  bad: string;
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

const liftRoles = (roles: ChartRoles, lift: (hex: string) => string): ChartRoles => {
  const { sources, ...one } = roles;
  return { sources: sources.map(lift), ...(Object.fromEntries(Object.entries(one).map(([role, hex]) => [role, lift(hex)])) as Omit<ChartRoles, 'sources'>) };
};

const palette = (
  id: CategoryPaletteId,
  name: string,
  description: string,
  light: readonly string[],
  greys: readonly string[],
  chart: ChartRoles,
  dark: (hex: string) => string = liftForDark,
): CategoryPalette => ({
  id,
  name,
  description,
  light,
  dark: light.map(dark),
  chart: { light: chart, dark: liftRoles(chart, dark) },
  greys,
});

/** A palette's chart colours, written in one line apiece below. */
const roles = (
  sources: readonly string[],
  [essential, lifestyle, debts, trip, savings, investments, over]: readonly string[],
  [main, mainLight, goal, income]: readonly string[],
  [good, warn, bad]: readonly string[],
): ChartRoles => ({ sources, essential: essential!, lifestyle: lifestyle!, debts: debts!, trip: trip!, savings: savings!, investments: investments!, over: over!, main: main!, mainLight: mainLight!, goal: goal!, income: income!, good: good!, warn: warn!, bad: bad! });

export const CATEGORY_PALETTES: readonly CategoryPalette[] = [
  palette(
    'iphone',
    'iPhone colours',
    'clean, matches the phone',
    ['#ff3b30', '#ff9500', '#34c759', '#00c7be', '#32ade6', '#007aff', '#5856d6', '#af52de', '#ff5fa2', '#a2845e', '#8e8e93', '#ffcc00', '#30b0c7', '#ff6f61', '#a4d65e', '#b19cd9', '#5f6b7a'],
    ['#8e8e93', '#5f6b7a'],
    // I1 · Apple blue (owner, 28 Nov 2026): blue the main colour, green the goals, indigo passive income.
    roles(
      ['#007aff', '#30b0c7', '#5856d6', '#af52de', '#32ade6'],
      ['#ff3b30', '#ff9500', '#34c759', '#00c7be', '#ffcc00', '#5856d6', '#ff9500'],
      ['#007aff', '#7fbfff', '#34c759', '#5856d6'],
      ['#34c759', '#ff9500', '#ff3b30'],
    ),
    (hex) => IOS_DARK[hex] ?? liftForDark(hex),
  ),
  palette(
    'balanced',
    'Balanced',
    'classic chart colours, even',
    ['#4e79a7', '#f28e2b', '#59a14f', '#e15759', '#76b7b2', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac', '#a0cbe8', '#ffbe7d', '#8cd17d', '#499894', '#86bcb6', '#d37295', '#79706e'],
    ['#bab0ac', '#79706e'],
    // Mauve the main colour, orange the goals, blue passive income.
    roles(
      ['#4e79a7', '#76b7b2', '#b07aa1', '#a0cbe8', '#86bcb6'],
      ['#e15759', '#f28e2b', '#59a14f', '#499894', '#edc948', '#b07aa1', '#f28e2b'],
      ['#b07aa1', '#d9b5cf', '#f28e2b', '#4e79a7'],
      ['#59a14f', '#f28e2b', '#e15759'],
    ),
  ),
  palette(
    'soft',
    'Soft',
    "light, today's flow chart",
    ['#ff8a1a', '#ff6090', '#ff9ec8', '#5a5ae6', '#96c8f0', '#94a647', '#c98a5a', '#b07cf0', '#22c3c3', '#c04ac0', '#2b8ae6', '#7b61ff', '#3fa7d6', '#f6a83a', '#9aa0a6', '#e8590c', '#00a5a0'],
    ['#9aa0a6'],
    // Pink the main colour, teal the goals, lavender passive income.
    roles(
      ['#5a5ae6', '#96c8f0', '#b07cf0', '#3fa7d6', '#2b8ae6'],
      ['#ff6090', '#f6a83a', '#94a647', '#22c3c3', '#ffd27a', '#7b61ff', '#f6a83a'],
      ['#ff6090', '#ff9ec8', '#22c3c3', '#b07cf0'],
      ['#94a647', '#f6a83a', '#e8590c'],
    ),
  ),
  palette(
    'nusantara',
    'Nusantara',
    'calm, batik and earth',
    // Blue first (owner, 28 Nov 2026, B2+): navy, light sky, teal and pale slate lead; steel and slate gave way to the two light blues.
    ['#283f7a', '#7fb3d5', '#1f6f8b', '#9fb0c8', '#d9a441', '#2e8b72', '#c0623b', '#6b4c8a', '#5f7a3a', '#8b3a3a', '#c9a227', '#b5838d', '#9c6b3f', '#4a5d23', '#a0522d', '#7d5a50', '#7a7a7a'],
    ['#7a7a7a'],
    // Navy the main colour, olive the goals, saffron passive income.
    roles(
      ['#283f7a', '#7fb3d5', '#556b8d', '#9fb0c8', '#3a7ca5'],
      ['#c0623b', '#d9a441', '#2e8b72', '#1f6f8b', '#c9a227', '#6b4c8a', '#d9a441'],
      ['#283f7a', '#7fb3d5', '#5f7a3a', '#d9a441'],
      ['#2e8b72', '#d9a441', '#8b3a3a'],
    ),
  ),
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

/** The chart colours a look draws in: the palette's light or dark set. */
export const chartRoles = (look: PaletteLook): ChartRoles => {
  const chosen = categoryPalette(look.palette).chart;
  return look.dark ? chosen.dark : chosen.light;
};

/**
 * Where in a palette's seventeen the colours of a shared event's own categories come from (owner, 28 Nov 2026, Ac2 with
 * 1b and 2b): the palette's first ten colours that are not grey, in reverse — the same family as the month's own
 * categories, starting from the other end — less the palette's trip colour (the whole event, on every other screen)
 * and its bad colour (overspent), so neither means two things.
 */
function eventColourPlaces(id: CategoryPaletteId): number[] {
  const chosen = categoryPalette(id);
  const { trip, bad } = chosen.chart.light;
  return chosen.light
    .map((hex, at) => ({ hex, at }))
    .filter(({ hex }) => !chosen.greys.includes(hex))
    .slice(0, 10)
    .reverse()
    .filter(({ hex }) => hex !== trip && hex !== bad)
    .map(({ at }) => at);
}

/**
 * The colours a shared event's categories are drawn in, in their list order: `count` of them, starting again from the
 * first once the palette's run out. The same rule colours anything else handed colours by order (Passive income's
 * "Who pays it"). Light or dark as `look` is.
 */
export function eventColours(look: PaletteLook, count: number): string[] {
  const places = eventColourPlaces(look.palette);
  const colours = paletteColours(look);
  return Array.from({ length: Math.max(0, count) }, (_, i) => colours[places[i % places.length]!]!);
}

/**
 * The built-in income categories in the order they take the palette's money-in colours (owner, 29 Nov 2026, 1b): the
 * usual biggest sources first, so the few a person has get the most different colours. Investment income is not here:
 * it wears passive income's colour.
 */
export const INCOME_KEY_ORDER: readonly string[] = [
  'income.salary',
  'income.freelance',
  'income.bonus',
  'income.side_business',
  'income.gifts',
  'income.affiliate',
  'income.cashback',
  'income.realized_gains',
  'income.other',
  // Added 30 Nov 2026, after the rest, so no older income category changes colour.
  'income.profit_payout',
  'income.personal_sales',
];

/**
 * An income category's colour (owner, 29 Nov 2026, 1b): each takes the palette's money-in colours (the money flow's
 * sources) less passive income's, so none looks like Investment income. A built-in one by its place in
 * `INCOME_KEY_ORDER`, one the owner made by a stable hash, starting again from the first once they run out.
 */
export function incomeColourFor(rootKey: string | null | undefined, rootId: string | null | undefined, look: PaletteLook = DEFAULT_PALETTE_LOOK): string {
  const roles = chartRoles(look);
  const colours = roles.sources.filter((hex) => hex !== roles.income);
  const at = rootKey ? INCOME_KEY_ORDER.indexOf(rootKey) : -1;
  const seed = rootKey ?? rootId ?? '';
  return colours[(at >= 0 ? at : hash(seed)) % colours.length]!;
}

/** `a` mixed into `b`, `amount` (0 to 1) of the way: 0 is `b`, 1 is `a`. */
export function mixColours(a: string, b: string, amount: number): string {
  const [x, y] = [hexToRgb(a), hexToRgb(b)];
  return rgbToHex(x.map((c, i) => y[i]! + (c - y[i]!) * amount));
}

const luminance = (hex: string): number => {
  const linear = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
};

/** The WCAG contrast ratio of two colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** The card a chart is drawn on, light and dark: the kit's `--ph-surface`. */
const SURFACE = { light: '#ffffff', dark: '#1c1c1e' } as const;
/** Small text needs this much contrast on its card to be read (WCAG AA). */
const TEXT_CONTRAST = 4.5;

/**
 * The palette's chart colours as the CSS custom properties the charts are drawn with, for a light or a dark page.
 *
 * Besides one property a role, the payday days' pale tints of good and bad (mixed with white at 30 % and 35 % on a
 * light page, with the dark card at 35 % and 42 % on a dark one), and an ink for good, watch and bad words beside a
 * chart: the palette's own colour where it is readable on the card, else the kit's own `--ph-up`, `--ph-warn` or
 * `--ph-alarm` — small words stay readable whatever the palette.
 */
export function chartVariables(look: PaletteLook): Record<string, string> {
  const r = chartRoles(look);
  const surface = look.dark ? SURFACE.dark : SURFACE.light;
  const ink = (hex: string, token: string) => (contrastRatio(hex, surface) >= TEXT_CONTRAST ? hex : `var(${token})`);
  return {
    ...Object.fromEntries(r.sources.map((hex, i) => [`--chart-src-${i + 1}`, hex])),
    '--chart-essential': r.essential,
    '--chart-lifestyle': r.lifestyle,
    '--chart-debts': r.debts,
    '--chart-trip': r.trip,
    '--chart-savings': r.savings,
    '--chart-investments': r.investments,
    '--chart-over': r.over,
    '--chart-main': r.main,
    '--chart-main-light': r.mainLight,
    '--chart-goal': r.goal,
    '--chart-income': r.income,
    '--mean-good': r.good,
    '--mean-warn': r.warn,
    '--mean-bad': r.bad,
    '--mean-good-tint': look.dark ? mixColours(r.good, surface, 0.35) : mixColours(r.good, surface, 0.3),
    '--mean-bad-tint': look.dark ? mixColours(r.bad, surface, 0.42) : mixColours(r.bad, surface, 0.35),
    '--mean-good-ink': ink(r.good, '--ph-up'),
    '--mean-warn-ink': ink(r.warn, '--ph-warn'),
    '--mean-bad-ink': ink(r.bad, '--ph-alarm'),
  };
}
