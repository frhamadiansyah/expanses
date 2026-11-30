import { evaluateAmount, groupedMajorString } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { EyeOff, Split } from 'lucide-react';
import { useApp } from '../../app/context';
import { cx } from '../../ui';
import { TreeLines, TreeStem } from '../../ui/native/TreeLines';
import { CategoryIcon } from '../categories/CategoryIcon';
import { WorkspaceBadge } from '../workspaces/WorkspaceBadge';
import { useBooks, useCategoryBooks } from '../workspaces/queries';
import { FormRow, RowGlyph } from './FormRow';
import { splitSummary } from './SplitSheet';
import { isNotCountedRow, type SplitRow } from './tx-form';

/*
 * The card's grid, not the kit's: a 10 px inset, then a 34 px lead slot with the 28 px glyph in its middle, then the
 * name. A part sits one level down — its 24 px icon level with the parent's name, its own name 34 px further.
 */
const PARENT_CENTRE = 10 + 34 / 2;
const PARENT_NAME = 10 + 34 + 10;
const PART_ICON = 24;
const PART_NAME = PARENT_NAME + PART_ICON + 10;

/**
 * A split on the card (owner, 28 Nov 2026, option b): the "Split categories" row with how many parts it has, and each
 * part under it on the tree line — its category's icon, its name and its figure. The parts are only read here: the row
 * and every part open the Split sheet, where they are changed. A part filed in another workspace wears that
 * workspace's letter on its icon's corner, as a list holding several workspaces marks a row.
 */
export function SplitCategoriesRows({
  splits,
  accounts,
  currency,
  onOpen,
}: {
  splits: readonly SplitRow[];
  accounts: readonly AccountRow[];
  /** What the parts post in: the Split sheet's currency. */
  currency: string;
  onOpen: () => void;
}) {
  const { ws } = useApp();
  const categoryBooks = useCategoryBooks().data ?? {};
  const books = useBooks().data ?? [];
  const elsewhere = (categoryId: string) => {
    const bookId = categoryBooks[categoryId];
    if (!bookId || bookId === ws.bookId) return null;
    return books.find((book) => book.id === bookId) ?? null;
  };
  return (
    <>
      {/* Wrapped for the stem under its glyph, so it draws its own hairline above. */}
      <div className="relative">
        <FormRow
          divided
          icon={
            <RowGlyph>
              <Split size={15} />
            </RowGlyph>
          }
          label="Split categories"
          value={splitSummary(splits)}
          onClick={onOpen}
        />
        <TreeStem depth={0} iconSize={28} />
      </div>
      {splits.map((row, i) => {
        const notCounted = isNotCountedRow(row);
        const name = notCounted ? 'Not counted' : row.categoryId ? (accounts.find((a) => a.id === row.categoryId)?.name ?? 'Category') : 'Choose a category';
        const minor = row.amount.trim() ? evaluateAmount(row.amount, currency) : null;
        return (
          // Read, not a control of its own: the Split categories row above is the way in for a keyboard and a reader.
          <div
            key={i}
            data-testid="split-part-row"
            onClick={onOpen}
            className="relative flex min-h-[44px] cursor-pointer items-center pr-[13px] active:bg-[var(--ph-fill)]"
            style={{ paddingLeft: PARENT_NAME }}
          >
            <TreeLines depth={1} tree={{ last: i === splits.length - 1, first: i === 0 }} at={{ centre: PARENT_CENTRE, icon: PARENT_NAME }} />
            {/* The hairline above: under the parent's row it starts at the parent's name, between parts at the part's. */}
            <span aria-hidden className="pointer-events-none absolute top-0 right-0 h-[0.5px] bg-[var(--ph-hair)]" style={{ left: i === 0 ? PARENT_NAME : PART_NAME }} />
            <span className="relative mr-[10px] shrink-0">
              {notCounted ? (
                <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--ph-fill)] text-[var(--ph-ink-3)]">
                  <EyeOff size={14} />
                </span>
              ) : (
                <>
                  <CategoryIcon categoryId={row.categoryId || null} accounts={accounts} size="sm" />
                  <WorkspaceBadge book={row.categoryId ? elsewhere(row.categoryId) : null} corner />
                </>
              )}
            </span>
            <span className={cx('min-w-0 flex-1 truncate text-subheadline leading-5 md:text-[14px]', row.categoryId || notCounted ? 'text-[var(--ph-ink)]' : 'text-[var(--ph-ink-3)]')}>{name}</span>
            <span data-testid="split-part-amount" className="tabular ml-[10px] shrink-0 text-subheadline leading-5 text-[var(--ph-ink-2)] md:text-[14px]">
              {minor === null ? '—' : groupedMajorString(minor, currency)}
            </span>
          </div>
        );
      })}
    </>
  );
}
