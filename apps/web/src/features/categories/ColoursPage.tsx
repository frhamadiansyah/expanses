import { CATEGORY_PALETTES, categoryPalette, categoryTree, formatMinor, isoDate, monthPeriod, PALETTE_KEY_ORDER, paletteColours, periodMonthOf } from '@expanses/core';
import { categoryTotalsIn } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useApp } from '../../app/context';
import { useAccounts, useInOpenBook } from '../../lib/queries';
import { cx } from '../../ui';
import { GROUP_GAP, GROUP_RADIUS, InsetGroup, InsetRow, PushedTitle, ROW_PAD_X, SCREEN } from '../../ui/native';
import { OTHER_COLOUR, ringSlices } from '../transactions/category-colours';
import { Donut, type DonutSlice, RingPicture } from '../transactions/Donut';
import { RING_SLICES } from '../transactions/ring-geometry';
import { useMonthStart, useOpenBook } from '../workspaces/queries';
import { useCategoryMarkColour } from './CategoryIcon';
import { setCategoryPalette, useCategoryLook } from './palette-choice';
import { type RingShape, setRingShape, useRingShape } from './ring-shape';
import { useCategorySetMembership } from './set-queries';

/** How many of a palette's colours its row shows: the ones a month's ring mostly draws. */
const STRIP = 11;

/** The shares a month with nothing spent yet is shown with, largest first: an example of the ring, no figures. */
const EXAMPLE_SHARES = [21, 17, 14, 11, 8, 6, 6, 4, 4, 3];

/**
 * Settings › Categories › Colours (owner, 28 Nov 2026): which palette the categories are drawn in, on this device. Each
 * row is a palette — its name, a few words, and its first colours — with ✓ on the one in use; a tap draws every
 * category in it at once. Under the list, the ring's shape — two small pictures of it to tap (R2, 28 Nov 2026) — and
 * this month's Expense ring in the chosen palette and shape.
 */
export function ColoursPage() {
  const look = useCategoryLook();
  const ring = usePreviewSlices();
  return (
    <div className={SCREEN}>
      <PushedTitle title="Colours" back="Categories" backTo="/categories" />
      <InsetGroup footer="Categories given their own colour keep it.">
        {CATEGORY_PALETTES.map((palette) => {
          const chosen = palette.id === look.palette;
          const colours = look.dark ? palette.dark : palette.light;
          return (
            <InsetRow
              key={palette.id}
              testId={`palette-${palette.id}`}
              label={palette.name}
              plain
              chevron={false}
              title={
                <>
                  {palette.name}
                  <span className="ml-[6px] text-footnote text-[var(--ph-ink-3)]">{palette.description}</span>
                </>
              }
              value={chosen ? <Check size={18} aria-label="Chosen" data-testid="palette-ticked" className="text-[var(--ph-ink)]" /> : undefined}
              below={
                <span aria-hidden className="flex gap-[3px]">
                  {colours.slice(0, STRIP).map((colour) => (
                    <i key={colour} className="block h-[13px] flex-1 rounded-[3px]" style={{ background: colour }} />
                  ))}
                </span>
              }
              onClick={() => setCategoryPalette(palette.id)}
            />
          );
        })}
      </InsetGroup>
      {ring && (
        <>
          <ShapeGroup ring={ring} />
          <div className="w-full rounded-[18px] bg-[var(--ph-surface)] px-[6px] py-[4px] md:max-w-2xl" data-testid="palette-preview">
            <Donut slices={ring.slices} totalMinor={ring.totalMinor} middle={ring.middle} label={ring.label} />
          </div>
        </>
      )}
    </div>
  );
}

const SHAPES: readonly { shape: RingShape; name: string }[] = [
  { shape: 'pills', name: 'Pills' },
  { shape: 'thin', name: 'Thin' },
];

/**
 * "Ring": two equal tiles side by side, each a small picture of the ring in one shape with its name under it. The one
 * in use has a dark edge and ✓; a tap draws every Expense ring in the other shape at once.
 */
function ShapeGroup({ ring }: { ring: PreviewSlices }) {
  const kept = useRingShape();
  return (
    <section className="w-full md:max-w-2xl" style={{ marginBottom: GROUP_GAP }} data-testid="ring-shape">
      <div className="bg-[var(--ph-surface)]" style={{ borderRadius: GROUP_RADIUS, padding: `10px ${ROW_PAD_X}px 12px` }}>
        <p className="text-subheadline leading-[20px] text-[var(--ph-ink)]">Ring</p>
        <div className="mt-[10px] grid grid-cols-2 gap-[10px]" role="radiogroup" aria-label="Ring shape">
          {SHAPES.map(({ shape, name }) => {
            const chosen = shape === kept;
            return (
              <button
                key={shape}
                type="button"
                role="radio"
                aria-checked={chosen}
                aria-label={name}
                data-testid={`ring-shape-${shape}`}
                onClick={() => setRingShape(shape)}
                className={cx(
                  'ph-focus ph-tap flex flex-col items-center rounded-[12px] border-[1.5px] px-[6px] pt-[6px] pb-[7px]',
                  chosen ? 'border-[var(--ph-ink)]' : 'border-[var(--ph-hair)]',
                )}
              >
                <RingPicture slices={ring.slices} totalMinor={ring.totalMinor} shape={shape} />
                <span className="mt-[2px] text-footnote leading-[18px] text-[var(--ph-ink)]">
                  {name}
                  {chosen && <span data-testid="ring-shape-ticked">{' ✓'}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

interface PreviewSlices {
  slices: DonutSlice[];
  totalMinor: number;
  middle: string;
  label: string;
}

/**
 * This month's Expense ring as Cashflow draws it — its top-level categories, ten slices and grey for the rest — in the
 * chosen palette. A month with nothing spent yet shows the built-in categories at example shares instead.
 */
function usePreviewSlices(): PreviewSlices | null {
  const { database, ws } = useApp();
  const accounts = useAccounts().data ?? [];
  const inOpenBook = useInOpenBook();
  const membership = useCategorySetMembership().data ?? {};
  const colourFor = useCategoryMarkColour();
  const look = useCategoryLook();
  const monthStart = useMonthStart();
  const eventsInCaps = useOpenBook()?.countEventsInBudget ?? false;
  const month = periodMonthOf(isoDate(new Date()), monthStart);
  const { from, to } = monthPeriod(month, monthStart);
  const totals = useQuery({
    queryKey: ['category-totals', ws.workspaceId, ws.bookId ?? null, 'expense', month, monthStart, eventsInCaps ? 'with-events' : 'without-events', null, 'not-monthly-in'],
    queryFn: () => categoryTotalsIn(database, ws, 'expense', from, to, { excludeEvents: !eventsInCaps, billMonths: true, leaveOutNotMonthly: false }),
  });
  if (!totals.data) return null;

  const tree = categoryTree(
    accounts.filter((a) => a.kind === 'expense' && membership[a.id] === undefined && inOpenBook(a)),
    totals.data.rows.map((row) => ({ accountId: row.accountId, amountBaseMinor: row.amountBaseMinor })),
  );
  const { shown, rest } = ringSlices(
    tree.map((node) => ({ id: node.id, totalMinor: node.totalMinor })),
    RING_SLICES,
    colourFor,
  );
  const names = new Map(tree.map((node) => [node.id, node.name]));
  const spentMinor = tree.reduce((sum, node) => sum + Math.max(0, node.totalMinor), 0);

  let slices: DonutSlice[];
  let middle: string;
  let label: string;
  if (shown.length > 0) {
    slices = shown.map((slice) => ({ key: slice.item.id, label: names.get(slice.item.id) ?? '', totalMinor: slice.totalMinor, colour: slice.colour }));
    const restMinor = rest.reduce((sum, item) => sum + item.totalMinor, 0);
    if (restMinor > 0) slices.push({ key: 'other', label: `${rest.length} smaller categor${rest.length === 1 ? 'y' : 'ies'}`, totalMinor: restMinor, colour: OTHER_COLOUR, grey: true });
    middle = formatMinor(spentMinor, totals.data.currency);
    label = 'Total spent';
  } else {
    // Nothing spent yet: the built-in categories in the palette's order, each in the colour it is drawn in.
    const roots = PALETTE_KEY_ORDER.map((key) => accounts.find((a) => a.systemKey === key && a.parentId === null && inOpenBook(a))).filter((a) => a !== undefined);
    const colours = paletteColours(look);
    slices = EXAMPLE_SHARES.map((share, index) => {
      const root = roots[index];
      return { key: root?.id ?? `example-${index}`, label: root?.name ?? '', totalMinor: share, colour: root ? colourFor(root.id) : colours[index]! };
    });
    slices.push({ key: 'other', label: 'Others', totalMinor: 100 - EXAMPLE_SHARES.reduce((sum, share) => sum + share, 0), colour: OTHER_COLOUR, grey: true });
    middle = categoryPalette(look.palette).name;
    label = 'Example';
  }
  return { slices, totalMinor: slices.reduce((sum, slice) => sum + slice.totalMinor, 0), middle, label };
}
