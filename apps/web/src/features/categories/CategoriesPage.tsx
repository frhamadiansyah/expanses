import { categoryPalette, categoryPath } from '@expanses/core';
import { type AccountRow, setCategoryOrder } from '@expanses/db';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Check, GripVertical, Plus, Search } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { usePhone } from '../../app/use-phone';
import { useAccounts, useInOpenBook, useInvalidateAll } from '../../lib/queries';
import { cx, ErrorBox } from '../../ui';
import { type CornerAction, InsetGroup, InsetRow, LargeTitle, SCREEN, SearchPill, SegmentedControl } from '../../ui/native';
import { pickerGroups } from '../transactions/CategoryPicker';
import { DayReorder, movedBy, reorderAttrs, ReorderScope } from '../transactions/DayReorder';
import { inChosenOrder, type ListKey, listKeyOf, listsToKeep } from './category-order';
import { CategoryIcon } from './CategoryIcon';
import { useCategoryLook } from './palette-choice';
import { useCategorySetMembership, useCategorySets } from './set-queries';
import { useCategoryActions } from './use-category-actions';

/**
 * One line of the tree, drawn as the picker draws it — icon, name, and a chevron, because the line is the way to
 * the category's own page. Nothing else rides on it: renaming, marking and archiving live on that page.
 *
 * In reorder mode (B4) the same line, never another element — a finger that went down on it while the list was still
 * still must stay on it when the list starts to wiggle — wiggles, opens nothing, and shows the grip in place of ›.
 * Focused, ↑ and ↓ move it among its siblings, for a keyboard.
 */
function CategoryLine({
  category,
  accounts,
  child,
  rule,
  wiggling,
  alt,
  onStep,
}: {
  category: AccountRow;
  accounts: AccountRow[];
  child: boolean;
  /** The hairline above it: every line but a group's first. */
  rule: boolean;
  wiggling: boolean;
  /** Wiggles the other way round from the line above. */
  alt: boolean;
  onStep: (by: -1 | 1) => void;
}) {
  return (
    <Link
      to="/categories/$categoryId"
      params={{ categoryId: category.id }}
      title={wiggling ? 'Drag to reorder' : categoryPath(accounts, category.id)}
      disabled={wiggling}
      draggable={false}
      tabIndex={wiggling ? 0 : undefined}
      data-testid="category-line"
      onKeyDown={(event: KeyboardEvent) => {
        if (!wiggling || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        onStep(event.key === 'ArrowUp' ? -1 : 1);
      }}
      className={cx(
        'ph-focus-inset relative flex w-full items-center gap-3 text-left',
        wiggling ? cx('ph-wiggle', alt && 'ph-wiggle-alt') : 'active:bg-[var(--ph-fill)]',
        child
          ? 'pl-[34px] before:absolute before:top-0 before:bottom-1/2 before:left-5 before:w-[10px] before:rounded-bl-lg before:border-b-[1.5px] before:border-l-[1.5px] before:border-[var(--ph-hair)]'
          : 'pl-[14px]',
      )}
    >
      <CategoryIcon categoryId={category.id} accounts={accounts} size={child ? 'sm' : 'md'} />
      <span className={cx('ph-row-body flex min-h-[46px] min-w-0 flex-1 items-center gap-2 pr-[14px]', rule && 'border-t-[0.5px] border-[var(--ph-hair)]')}>
        <span className={cx('min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]', !child && 'font-semibold')}>{category.name}</span>
        <span aria-hidden className={cx('shrink-0 text-body leading-none text-[var(--ph-chevron)]', wiggling && 'hidden')}>
          {'›'}
        </span>
        {wiggling && (
          <span
            aria-hidden
            data-reorder-handle=""
            data-testid="reorder-handle"
            className="-my-[6px] -mr-[8px] flex h-[40px] w-[36px] shrink-0 cursor-grab touch-none items-center justify-center text-[var(--ph-ink-3)] active:cursor-grabbing"
          >
            <GripVertical size={18} />
          </span>
        )}
      </span>
    </Link>
  );
}

/**
 * The Categories list: the same tree the category picker draws, one card per top-level category, every line a link
 * to that category's page. 🔍 in the corner swaps a search field into the title's row, as Cashflow's does, and it
 * narrows the tree the way the picker's does — by `pickerGroups`, so the two can never disagree about what a category list holds.
 */
export function CategoriesPage() {
  const { kind = 'expense' } = useSearch({ from: '/categories' });
  const navigate = useNavigate();
  const accounts = useAccounts().data ?? [];
  const membership = useCategorySetMembership().data ?? {};
  const inOpenBook = useInOpenBook();
  const sets = useCategorySets().data ?? [];
  const actions = useCategoryActions();
  const look = useCategoryLook();
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const phone = usePhone();
  // Reorder mode (owner's B4, 1 Dec 2026): a press and hold on any line starts it, ✓ keeps the order and ends it.
  const [wiggling, setWiggling] = useState(false);
  const [chosen, setChosen] = useState<Record<ListKey, string[]>>({});
  // The whole tree only: a search shows part of a list, and a part cannot be put in order.
  const canReorder = !search.trim();
  // The monthly tree only, and only the open book's: a set's categories are managed on the sets page.
  const groups = inChosenOrder(pickerGroups(accounts, kind, membership, inOpenBook, search), (group) => group.root.id, chosen[listKeyOf(kind, null)]).map((group) => ({
    ...group,
    children: inChosenOrder(group.children, (child) => child.id, chosen[group.root.id]),
  }));

  const keptOrder = (key: ListKey) =>
    accounts
      .filter((a) => a.subtype === 'category' && (key.startsWith('top:') ? a.parentId === null && `top:${a.kind}` === key : a.parentId === key))
      .map((a) => a.id);
  const isTop = (id: string) => accounts.find((a) => a.id === id)?.parentId === null;
  const toKeep = () => listsToKeep(chosen, keptOrder, isTop);

  // Leaving the page while the rows still wiggle keeps what was moved, as ✓ would: nothing on this page undoes a move.
  const { database, ws } = useApp();
  const invalidateAll = useInvalidateAll();
  const leaving = useRef<() => void>(() => {});
  leaving.current = () => {
    const lists = toKeep();
    if (lists.length === 0) return;
    void (async () => {
      for (const ids of lists) await setCategoryOrder(database, ws, ids);
      await invalidateAll();
    })().catch((error: unknown) => console.warn('The category order could not be kept', error));
  };
  useEffect(() => () => leaving.current(), []);

  const startWiggling = () => {
    setWiggling(true);
    setSearching(false);
  };
  const done = async () => {
    const lists = toKeep();
    // Saved first, then out of the wiggle: what shows ＋ again is the order already kept, and a refused save stays in
    // reorder mode to try again.
    if (lists.length > 0 && !(await actions.order(lists))) return;
    setWiggling(false);
    setChosen({});
  };
  const moved = (key: ListKey) => (_movedId: string, order: string[]) => setChosen((was) => ({ ...was, [key]: order }));
  const step = (key: ListKey, order: readonly string[], id: string) => (by: -1 | 1) => {
    const next = movedBy(order, id, by);
    if (next) setChosen((was) => ({ ...was, [key]: next }));
  };

  /* The primary action is a corner glyph at every width, not a dark rectangle beside the title. While the rows wiggle, one ✓. */
  const corner: CornerAction[] = wiggling
    ? [{ key: 'done', label: 'Done', glyph: <Check size={20} aria-hidden />, run: () => void done() }]
    : [
        { key: 'add', label: 'Add category', glyph: <Plus size={22} aria-hidden />, run: () => actions.add(kind, null) },
        { key: 'search', label: 'Search', glyph: <Search size={20} aria-hidden />, pressed: searching, run: () => setSearching((was) => !was) },
      ];
  // Cashflow's search: the kit's pill drawn in the title's own row, so nothing below it moves when it opens.
  const searchField = (
    <SearchPill
      value={search}
      onChange={setSearch}
      onClose={() => {
        setSearch('');
        setSearching(false);
      }}
      placeholder="Search categories…"
      label="Search categories"
    />
  );

  return (
    <div className={SCREEN}>
      <LargeTitle title="Categories" actions={corner} field={searching && !wiggling ? searchField : undefined} />
      {/* The palette every category without a colour of its own is drawn in, on this device (owner, 28 Nov 2026). */}
      <InsetGroup>
        <InsetRow title="Colours" plain value={categoryPalette(look.palette).name} to="/categories/colours" testId="categories-colours" />
      </InsetGroup>
      <SegmentedControl
        className="mb-[18px] md:max-w-xs"
        label="Which categories"
        segments={[
          { key: 'expense', label: 'Expense' },
          { key: 'income', label: 'Income' },
        ]}
        value={kind}
        onChange={(key) => void navigate({ to: '/categories', search: key === 'income' ? { kind: 'income' } : {}, replace: true })}
      />
      <ErrorBox error={actions.error} />

      <div className="w-full md:max-w-2xl" data-testid="category-tree" data-reordering={wiggling ? '' : undefined}>
        {/* One list of groups, each with its own list of sub-categories: a group moves whole, a sub-category inside its group. */}
        <ReorderScope enabled={canReorder}>
          <DayReorder enabled={canReorder} phone={phone} hold onLift={startWiggling} onMove={moved(listKeyOf(kind, null))} className="flex flex-col gap-[10px]">
            {groups.map((group, groupIndex) => {
              const tops = groups.map((g) => g.root.id);
              const kids = group.children.map((child) => child.id);
              return (
                <li key={group.root.id} {...reorderAttrs(group.root.id)} data-testid="category-group" className="list-none rounded-[18px]">
                  <div className="overflow-hidden rounded-[18px] bg-[var(--ph-surface)] py-1">
                    <CategoryLine
                      category={group.root}
                      accounts={accounts}
                      child={false}
                      rule={false}
                      wiggling={wiggling}
                      alt={groupIndex % 2 === 1}
                      onStep={step(listKeyOf(kind, null), tops, group.root.id)}
                    />
                    {group.children.length > 0 && (
                      <DayReorder enabled={canReorder} phone={phone} hold onLift={startWiggling} onMove={moved(group.root.id)}>
                        {group.children.map((child, index) => (
                          <li key={child.id} {...reorderAttrs(child.id)} className="list-none">
                            <CategoryLine
                              category={child}
                              accounts={accounts}
                              child
                              rule
                              wiggling={wiggling}
                              alt={(groupIndex + index) % 2 === 0}
                              onStep={step(group.root.id, kids, child.id)}
                            />
                          </li>
                        ))}
                      </DayReorder>
                    )}
                  </div>
                </li>
              );
            })}
          </DayReorder>
        </ReorderScope>
        {groups.length === 0 && (
          <p className="px-1 py-3 text-subheadline text-[var(--ph-ink-3)]">
            {search.trim() ? 'Nothing here by that name.' : `No ${kind} categories in this workspace yet.`}
          </p>
        )}
      </div>

      {kind === 'expense' && (
        <InsetGroup className="mt-[18px]" footer="Categories an event draws on, kept out of the list above.">
          <InsetRow title="Sets" value={sets.length} to="/categories/sets" />
        </InsetGroup>
      )}

    </div>
  );
}
