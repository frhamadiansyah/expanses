import type { BudgetLine } from '@expanses/core';
import type { AccountRow, BudgetRow } from '@expanses/db';
import { History } from 'lucide-react';
import { useState } from 'react';
import { Sheet } from '../../app/Sheet';
import { cx } from '../../ui';
import { SearchPill } from '../../ui/native';
import { CategoryIcon } from '../categories/CategoryIcon';
import type { SpendHistory } from './budget-view';
import { type AddRow, addBudgetGroups } from './plan-view';

/** A row's right end, style "i" (owner, 26 Nov 2026): the budget in ink, last month lighter after its mark, or a dash. */
function RowValue({ row }: { row: AddRow }) {
  const { value } = row;
  if (value.kind === 'budget') return <span className="tabular shrink-0 text-[15px] text-[var(--ph-ink)]">{value.figure}</span>;
  if (value.kind === 'last') {
    return (
      <span className="tabular inline-flex shrink-0 items-center gap-[4px] text-[14px] text-[var(--ph-ink-3)]" title="Spent last month">
        <History size={13} aria-label="Last month" />
        {value.figure}
      </span>
    );
  }
  return (
    <span className="shrink-0 text-[15px] text-[var(--ph-ink-3)]" aria-label="No budget, nothing last month">
      —
    </span>
  );
}

/** One category of the tree: its icon, its name and its figure; a tap opens its budget sheet. */
function AddRowButton({ row, accounts, child, onPick }: { row: AddRow; accounts: AccountRow[]; child: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      data-testid={`add-row-${row.name}`}
      className={cx(
        'ph-focus-inset relative flex w-full items-center gap-3 text-left active:bg-[var(--ph-fill)]',
        // The category picker's elbow: a child hangs off the root above it by a line that turns into the row.
        child
          ? 'pl-[34px] before:absolute before:top-0 before:bottom-1/2 before:left-5 before:w-[10px] before:rounded-bl-lg before:border-b-[1.5px] before:border-l-[1.5px] before:border-[var(--ph-hair)]'
          : 'pl-[14px]',
      )}
    >
      {!child && <CategoryIcon categoryId={row.id} accounts={accounts} size="md" />}
      <span className="ph-row-body flex min-h-[46px] min-w-0 flex-1 items-center gap-2 pr-[14px]">
        <span className={cx('min-w-0 flex-1 truncate text-[15px] text-[var(--ph-ink)]', !child && 'font-semibold')}>{row.name}</span>
        <RowValue row={row} />
        <span aria-hidden className="shrink-0 text-[17px] leading-none text-[var(--ph-chevron)]">
          {'›'}
        </span>
      </span>
    </button>
  );
}

/**
 * ＋ Add a budget, from the Plan tab: a search, then every spending category with the whole tree open, as the category
 * picker draws it. Each row says its budget, or what it spent last month, or nothing; a tap opens the category's
 * budget sheet — empty for one with no budget yet.
 */
export function AddBudgetSheet({
  lines,
  budgets,
  history,
  currency,
  accounts,
  onPick,
  onClose,
}: {
  lines: readonly BudgetLine[];
  budgets: readonly BudgetRow[];
  history: ReadonlyMap<string, SpendHistory> | null;
  currency: string;
  accounts: AccountRow[];
  onPick: (categoryId: string) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const groups = addBudgetGroups(lines, budgets, history, currency, search);
  return (
    <Sheet grouped tall title="Add a budget" onClose={onClose}>
      <div className="flex flex-col gap-[10px]" data-testid="add-budget">
        <SearchPill value={search} onChange={setSearch} onClose={() => setSearch('')} placeholder="Search categories" label="Search categories" />
        {groups.map((group) => (
          <div
            key={group.root.id}
            className="overflow-hidden rounded-[18px] bg-[var(--ph-surface)] [&>*:first-child]:pt-1 [&>*:last-child]:pb-1 [&>*+*>.ph-row-body]:border-t-[0.5px] [&>*+*>.ph-row-body]:border-[var(--ph-hair)]"
          >
            <AddRowButton row={group.root} accounts={accounts} child={false} onPick={() => onPick(group.root.id)} />
            {group.children.map((child) => (
              <AddRowButton key={child.id} row={child} accounts={accounts} child onPick={() => onPick(child.id)} />
            ))}
          </div>
        ))}
        {groups.length === 0 && <p className="px-1 py-3 text-[15px] text-[var(--ph-ink-3)]">{search.trim() ? 'Nothing here by that name.' : 'No spending categories yet.'}</p>}
      </div>
    </Sheet>
  );
}
