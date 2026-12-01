import type { BudgetLine } from '@expanses/core';
import type { AccountRow, BudgetRow } from '@expanses/db';
import { History } from 'lucide-react';
import { useState } from 'react';
import { Sheet } from '../../app/Sheet';
import { usePhone } from '../../app/use-phone';
import { InsetGroup, SearchPill } from '../../ui/native';
import { useCategoryMarks } from './budget-rows';
import type { SpendHistory } from './budget-view';
import { BudgetTreeRow, type TreeRowText } from './BudgetTree';
import { type AddRow, addBudgetGroups } from './plan-view';
import { categoryRank } from './budget-tree';

/**
 * A row's right end, style "i" (owner, 26 Nov 2026): the budget in ink, last month lighter after its mark, or a dash.
 * In the regular weight, as before the rows took the Plan tab's look.
 */
function RowValue({ row }: { row: AddRow }) {
  const { value } = row;
  if (value.kind === 'budget') return <span className="tabular shrink-0 text-subheadline font-normal whitespace-nowrap text-[var(--ph-ink)]">{value.figure}</span>;
  if (value.kind === 'last') {
    return (
      <span className="tabular inline-flex shrink-0 items-center gap-[4px] text-subheadline font-normal whitespace-nowrap text-[var(--ph-ink-3)]" title="Spent last month">
        <History size={13} aria-label="Last month" />
        {value.figure}
      </span>
    );
  }
  return (
    <span className="shrink-0 text-subheadline font-normal text-[var(--ph-ink-3)]" aria-label="No budget, nothing last month">
      —
    </span>
  );
}

/** A row's words: its name, and no label of its own — the name and its right end are what a screen reader hears. */
const words = (row: AddRow): TreeRowText => ({ title: row.name, figure: '', under: '', aside: '', label: '' });

/**
 * ＋ Add a budget, from the Plan tab: a search, then every spending category with the whole tree open, drawn as the
 * Plan tab's Budgets tree (owner, 28 Nov 2026): a parent with its icon, its sub-categories with their own smaller
 * icons on its name's edge, the tree line between them, one line each. Each row says its budget, or what it spent last month, or nothing;
 * a tap opens the category's budget sheet — empty for one with no budget yet. A search keeps a parent's card with only
 * the sub-categories that match, the same rows.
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
  // A phone's search is the pill at the sheet's foot; a wide screen keeps it on top of the list.
  const phone = usePhone();
  const [finding, setFinding] = useState(false);
  const markOf = useCategoryMarks(accounts);
  const groups = addBudgetGroups(lines, budgets, history, currency, search, categoryRank(accounts));
  return (
    <Sheet
      grouped
      tall
      title="Add a budget"
      onClose={onClose}
      search={{ value: search, onChange: setSearch, active: finding, onActive: setFinding, placeholder: 'Search categories', label: 'Search categories' }}
    >
      <div className="flex flex-col gap-[10px]" data-testid="add-budget">
        {!phone && <SearchPill value={search} onChange={setSearch} onClose={() => setSearch('')} placeholder="Search categories" label="Search categories" />}
        <div>
          {groups.map((group) => (
            <InsetGroup key={group.root.id}>
              <BudgetTreeRow
                oneLine
                text={words(group.root)}
                mark={markOf(group.root.id)}
                value={<RowValue row={group.root} />}
                stem={group.children.length > 0}
                onOpen={() => onPick(group.root.id)}
                testId={`add-row-${group.root.name}`}
              />
              {group.children.map((child, index) => (
                <BudgetTreeRow
                  key={child.id}
                  oneLine
                  text={words(child)}
                  mark={markOf(child.id)}
                  value={<RowValue row={child} />}
                  tree={{ first: index === 0, last: index === group.children.length - 1 }}
                  onOpen={() => onPick(child.id)}
                  testId={`add-row-${child.name}`}
                />
              ))}
            </InsetGroup>
          ))}
        </div>
        {groups.length === 0 && <p className="px-1 py-3 text-subheadline text-[var(--ph-ink-3)]">{search.trim() ? 'Nothing here by that name.' : 'No spending categories yet.'}</p>}
      </div>
    </Sheet>
  );
}
