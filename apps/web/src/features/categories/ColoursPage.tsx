import { CATEGORY_PALETTES, categoryPalette, categoryTree, formatMinor, isoDate, monthPeriod, PALETTE_KEY_ORDER, paletteColours, periodMonthOf } from '@expanses/core';
import { categoryTotalsIn } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useApp } from '../../app/context';
import { useAccounts, useInOpenBook } from '../../lib/queries';
import { InsetGroup, InsetRow, PushedTitle, SCREEN } from '../../ui/native';
import { OTHER_COLOUR, ringSlices } from '../transactions/category-colours';
import { Donut, type DonutSlice } from '../transactions/Donut';
import { useMonthStart, useOpenBook } from '../workspaces/queries';
import { useCategoryMarkColour } from './CategoryIcon';
import { setCategoryPalette, useCategoryLook } from './palette-choice';
import { useCategorySetMembership } from './set-queries';

/** How many of a palette's colours its row shows: the ones a month's ring mostly draws. */
const STRIP = 11;

/** The shares a month with nothing spent yet is shown with, largest first: an example of the ring, no figures. */
const EXAMPLE_SHARES = [22, 17, 14, 12, 8, 7, 6, 5];

/**
 * Settings › Categories › Colours (owner, 28 Nov 2026): which palette the categories are drawn in, on this device. Each
 * row is a palette — its name, a few words, and its first colours — with ✓ on the one in use; a tap draws every
 * category in it at once. Under the list, this month's Expense ring in the chosen palette.
 */
export function ColoursPage() {
  const look = useCategoryLook();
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
                  <span className="ml-[6px] text-[12.5px] text-[var(--ph-ink-3)]">{palette.description}</span>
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
      <PreviewRing />
    </div>
  );
}

/**
 * This month's Expense ring as Cashflow draws it — its top-level categories, eight slices and grey for the rest — in the
 * chosen palette. A month with nothing spent yet shows the built-in categories at example shares instead.
 */
function PreviewRing() {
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
    8,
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
    if (restMinor > 0) slices.push({ key: 'other', label: `${rest.length} smaller categor${rest.length === 1 ? 'y' : 'ies'}`, totalMinor: restMinor, colour: OTHER_COLOUR });
    middle = formatMinor(spentMinor, totals.data.currency);
    label = 'Spent this month';
  } else {
    // Nothing spent yet: the built-in categories in the palette's order, each in the colour it is drawn in.
    const roots = PALETTE_KEY_ORDER.map((key) => accounts.find((a) => a.systemKey === key && a.parentId === null && inOpenBook(a))).filter((a) => a !== undefined);
    const colours = paletteColours(look);
    slices = EXAMPLE_SHARES.map((share, index) => {
      const root = roots[index];
      return { key: root?.id ?? `example-${index}`, label: root?.name ?? '', totalMinor: share, colour: root ? colourFor(root.id) : colours[index]! };
    });
    slices.push({ key: 'other', label: 'Others', totalMinor: 100 - EXAMPLE_SHARES.reduce((sum, share) => sum + share, 0), colour: OTHER_COLOUR });
    middle = categoryPalette(look.palette).name;
    label = 'Example';
  }
  const ringTotal = slices.reduce((sum, slice) => sum + slice.totalMinor, 0);
  return (
    <div className="w-full rounded-[18px] bg-[var(--ph-surface)] px-[6px] py-[4px] md:max-w-2xl" data-testid="palette-preview">
      <Donut slices={slices} totalMinor={ringTotal} middle={middle} label={label} />
    </div>
  );
}
