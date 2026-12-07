import { CARD_CASHBACK, categoryPath, categoryVisual } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { Link } from '@tanstack/react-router';
import { Check, Tag } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Sheet, SheetAddButton, SheetSearchButton } from '../../app/Sheet';
import { usePhone } from '../../app/use-phone';
import { useAccounts, useInOpenBook } from '../../lib/queries';
import { cx } from '../../ui';
import { SearchPill, SegmentedControl, type TreePlace, TreeLines, TreeStem } from '../../ui/native';
import { NESTED_ICON, nestedPad, ROW_ICON, ROW_ICON_GAP, ROW_PAD_X, TAP } from '../../ui/native/metrics';
import { CategoryIcon, ICONS, MarkChip } from '../categories/CategoryIcon';
import { categoryGroups, offeredCategories, setCategoriesElsewhere } from '../categories/offered';
import { useCategorySetMembership } from '../categories/set-queries';
import { useEventColourOf } from '../events/event-colours';
import { useCategoryBooks, useCategoryWorkspaces } from '../workspaces/queries';
import { RowGlyph } from './FormRow';
import { useNewCategoryForm } from './NewCategorySheet';
import { useShareCategoryIds } from './queries';
import { CARD_CASHBACK_CHOICE, isCardCashbackChoice } from './tx-form';

/** One top-level category and what hangs off it — the card the picker draws per root. */
export interface PickerGroup {
  root: AccountRow;
  children: AccountRow[];
}

/**
 * The categories a picker may offer, as a tree: each root, then what hangs off it.
 *
 * The filter and the grouping are `offered.ts`'s, shared with `CategoryOptions` — of this kind, still open, not
 * part of a category set, and filed in the **open book**, because a picker that skips `inOpenBook` offers two
 * buttons nothing on screen tells apart and files this spending in the workspace it does not belong to.
 *
 * `search` narrows on the whole path, so typing "food" keeps everything under Food and beverage and typing
 * "boba" keeps Boba alone. The narrowing happens **before** the grouping on purpose: `categoryGroups` lets a
 * child whose parent is not itself offered stand as its own root, so a search that matches only a child still
 * shows that child rather than hiding it under a parent that was filtered away.
 */
export function pickerGroups(
  accounts: AccountRow[],
  kind: 'expense' | 'income',
  membership: Record<string, unknown>,
  inOpenBook: (a: AccountRow) => boolean,
  search = '',
  /** An event's set, offered in place of the monthly tree (`offeredCategories`). */
  setId: string | null = null,
): PickerGroup[] {
  const offered = offeredCategories(accounts, kind, membership, inOpenBook, setId);
  const wanted = search.trim().toLowerCase();
  const matching = wanted ? offered.filter((a) => categoryPath(accounts, a.id).toLowerCase().includes(wanted)) : offered;
  return categoryGroups(matching);
}

/** A shared event's own category (shared events §6): the event's list, not a workspace's tree. */
export interface EventCategoryChoice {
  categoryId: string;
  name: string;
  icon: string | null;
  archived: boolean;
}

/**
 * The drawing an event category was given, from the same bundled set the tree's categories draw from. With `colour` —
 * the category's events-rule colour (`useEventColourOf`) — it is the tree's own tinted circle; without, the grey glyph.
 */
export function EventCategoryGlyph({ icon, tone, colour }: { icon: string | null; tone?: 'fill' | 'trip'; colour?: string }) {
  const Icon = (icon ? ICONS[icon] : undefined) ?? Tag;
  if (colour) return <MarkChip Glyph={Icon} colour={colour} size="row" />;
  return (
    <RowGlyph tone={tone}>
      <Icon size={15} />
    </RowGlyph>
  );
}

/**
 * The picker in a shared event: one card of the event's categories, "No category" first — an expense may have none,
 * and is then filed under the event's own "Shared spending". No tabs (no event holds income), no New category and no
 * Manage categories: an event's categories are its people's, kept on the event, never a workspace's tree. Its rows are
 * the tree's (owner, 28 Nov 2026, 8b): each category's circle in its events-rule colour, the ring's, and its name in
 * 14 px medium; an event's list has no sub-categories, so no tree lines.
 */
function EventCategoryList({ categories, value, onPick }: { categories: readonly EventCategoryChoice[]; value: string; onPick: (categoryId: string) => void }) {
  const colourOf = useEventColourOf(categories);
  // One already on the expense stays offered after it is archived, so the row never reads blank; nothing else archived.
  const offered = categories.filter((c) => !c.archived || c.categoryId === value);
  return (
    <div className="overflow-hidden rounded-[18px] bg-[var(--ph-surface)]">
      <PickerRow icon={<EventCategoryGlyph icon={null} />} name="No category" chosen={value === ''} separator={false} onClick={() => onPick('')} />
      {offered.map((c) => (
        <PickerRow
          key={c.categoryId}
          icon={<EventCategoryGlyph icon={c.icon} colour={colourOf(c.categoryId)} />}
          name={c.name}
          chosen={c.categoryId === value}
          separator
          onClick={() => onPick(c.categoryId)}
        />
      ))}
    </div>
  );
}

/** Where a top-level row's name starts: past the row's padding, the 28 px icon and its gap; a sub-category starts here. */
const NAME_EDGE = nestedPad(1);
/** Where a sub-category's name starts: past its own 24 px icon and the gap, as on the Assets page's tree. */
const CHILD_NAME_EDGE = nestedPad(1) + NESTED_ICON + ROW_ICON_GAP;

/**
 * One row of the picker, in the Budget tree's look (owner, 28 Nov 2026): a 28 px icon at the row's padding, the name
 * in 14 px medium past it, the ✓ at the right; a hairline over every row but a card's first. A sub-category (`tree`)
 * is laid out as the Assets page's tree children (owner, 28 Nov 2026: "I want to see sub-category icons too"): its own
 * 24 px icon on its parent's name's edge, its name past it, the tree line turning in at its middle and ending before
 * the icon; the hairline between sub-categories from their names, the one under the parent from the parent's name. A
 * parent with sub-categories under it starts the line under its icon (`stem`).
 */
function PickerRow({
  icon,
  name,
  chosen,
  separator,
  tree,
  stem = false,
  title,
  testId,
  ticks = false,
  onClick,
}: {
  icon?: ReactNode;
  name: string;
  chosen: boolean;
  separator: boolean;
  tree?: TreePlace;
  stem?: boolean;
  title?: string;
  testId?: string;
  /** A row of a list that ticks several (Counted from): a checkbox to a screen reader, its ✓ whether it is ticked. */
  ticks?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      {...(ticks ? { role: 'checkbox', 'aria-checked': chosen } : { 'aria-current': chosen ? ('true' as const) : undefined })}
      onClick={onClick}
      title={title}
      data-testid={testId}
      className="ph-focus-inset relative flex w-full items-center text-left active:bg-[var(--ph-fill)]"
      style={{ gap: ROW_ICON_GAP, minHeight: TAP, padding: `8px ${ROW_PAD_X}px 8px ${tree || !icon ? NAME_EDGE : ROW_PAD_X}px` }}
    >
      {separator && (
        <span
          aria-hidden
          className="pointer-events-none absolute top-0 bg-[var(--ph-hair)]"
          style={{ height: 0.5, left: tree && icon && !tree.first ? CHILD_NAME_EDGE : NAME_EDGE, right: ROW_PAD_X }}
        />
      )}
      {tree && <TreeLines depth={1} tree={tree} />}
      {stem && icon && <TreeStem depth={0} iconSize={ROW_ICON} />}
      {icon}
      <span className="min-w-0 flex-1 truncate text-subheadline leading-[20px] font-medium text-[var(--ph-ink)]">{name}</span>
      {chosen && <Check size={18} aria-hidden className="shrink-0 text-[var(--ph-tint)]" />}
    </button>
  );
}

/**
 * One card of the tree: the root with its icon, then what hangs off it with its own; the whole path as `title`. With
 * `ticked`, a list that ticks several (owner, 7 Dec 2026, W1: Yearly income's Counted from) draws the same card, a ✓
 * on each ticked row, and a tap toggles that row rather than picking it.
 */
export function CategoryCard({
  group,
  accounts,
  value,
  ticked,
  onPick,
}: {
  group: PickerGroup;
  accounts: AccountRow[];
  value?: string;
  ticked?: ReadonlySet<string>;
  onPick: (id: string) => void;
}) {
  const { root, children } = group;
  const chosen = (id: string) => (ticked ? ticked.has(id) : id === value);
  return (
    <div className="overflow-hidden rounded-[18px] bg-[var(--ph-surface)]">
      <PickerRow
        icon={<CategoryIcon categoryId={root.id} accounts={accounts} size="row" />}
        name={root.name}
        chosen={chosen(root.id)}
        separator={false}
        stem={children.length > 0}
        title={categoryPath(accounts, root.id)}
        ticks={!!ticked}
        testId={ticked ? `counted-from-${root.name}` : undefined}
        onClick={() => onPick(root.id)}
      />
      {children.map((child, index) => (
        <PickerRow
          key={child.id}
          icon={<CategoryIcon categoryId={child.id} accounts={accounts} size="sm" />}
          name={child.name}
          chosen={chosen(child.id)}
          separator
          tree={{ first: index === 0, last: index === children.length - 1 }}
          title={categoryPath(accounts, child.id)}
          ticks={!!ticked}
          testId={ticked ? `counted-from-${child.name}` : undefined}
          onClick={() => onPick(child.id)}
        />
      ))}
    </div>
  );
}

/** Cashback & rewards into a credit card's mark: its badge-percent in the income green, before the book holds it. */
export function CardCashbackMark({ size = 'md' }: { size?: 'md' | 'sm' | 'row' }) {
  const look = categoryVisual(CARD_CASHBACK.key, CARD_CASHBACK.key);
  return <MarkChip Glyph={ICONS[look.icon] ?? Tag} colour={look.colour} size={size} />;
}

/**
 * Choosing a category, for every screen that files one: the form's Category row and the list's category gesture.
 *
 * B7's tree — one card per top-level category, its children under it in the Budget tree's look (owner, 28 Nov 2026:
 * tree lines, names on the parent name's edge), ⌕ in the header for a search and
 * **＋** in the header makes a new category. Tapping a parent picks the parent: "Food and beverage" is a real answer, not
 * a heading, and a tree that only let leaves be chosen would take that answer away.
 *
 * One component, every way in. The card and the row each open this and neither was
 * touched to give them the tree — which is the point: a second picker is a second place for the workspace
 * filter to be forgotten, and forgetting it files one workspace's spending in another.
 *
 * A button's accessible name is the category's own name and the whole path is its `title`: a name reading
 * "Restaurants Food and beverage › Restaurants" is a name nobody can ask for, by voice or in a test.
 */
export function CategoryPicker({
  kind,
  lockKind = false,
  title = 'Select category',
  value,
  setId = null,
  eventCategories,
  onPick,
  onClose,
  onSplit,
  splitRefusal = null,
  bookId,
  header,
  onNone,
  noneChosen = !value,
  cardCashback = false,
  reimbursement,
}: {
  /** The tab the form is on, which is the kind the sheet opens showing. */
  kind: 'expense' | 'income';
  /**
   * Hide the Expense / Income control and offer `kind` alone. The list's category gesture re-files a purchase
   * through `expenseLines`, so an income category there would post a purchase against an income account: a
   * choice the sheet must not offer rather than a save that has to refuse it afterwards.
   */
  lockKind?: boolean;
  /** What the sheet is called. The list's gesture names the purchase being re-filed; a form just picks one. */
  title?: string;
  value?: string;
  /**
   * The set of the event the spending is being recorded into, when it draws on one: its categories are offered in
   * place of the monthly tree, for spending only — no set holds income.
   */
  setId?: string | null;
  /** A shared event's categories, offered in place of every workspace category (shared events §6, R14). */
  eventCategories?: readonly EventCategoryChoice[];
  onPick: (categoryId: string) => void;
  onClose: () => void;
  /**
   * Splitting the amount between several categories, offered as a row in the box at the list's foot, above Manage categories, while spending
   * is shown: the one place a purchase's category is chosen is also where it is chosen several times. Left out where
   * the form cannot carry a split (income, a captured draft, an edit of a shared purchase).
   */
  onSplit?: () => void;
  /** Why a split cannot be taken now — With already names people — said on the button, which is then greyed. */
  splitRefusal?: string | null;
  /**
   * The workspace to offer categories from instead of the open one: a saved transaction being moved to another
   * workspace picks among that workspace's categories. No New category then — it would be made in the open one.
   */
  bookId?: string;
  /** A row above the list (the split sheet's Workspace chooser), drawn only while the list is, not on New category. */
  header?: ReactNode;
  /**
   * "No category", offered first, for a screen that files a row left without one under Uncategorised: a wrong
   * category taken back. Left out, the row is not drawn — where a category has to be chosen.
   */
  onNone?: () => void;
  /** Whether No category carries the ✓: by default when nothing is chosen. */
  noneChosen?: boolean;
  /**
   * Offer Cashback & rewards, on its own at the top of the spending list: only for money back into a credit card
   * (`cardCashbackOffered`). Picking it picks the stand-in (`CARD_CASHBACK_CHOICE`); Save makes the book's own.
   */
  cardCashback?: boolean;
  /**
   * Money a Business or Work workspace pays back (owner, 30 Nov 2026): one Reimbursement row, first on the Income list,
   * only when some workspace pays back. It is no category: picking it turns the form into that transfer (`onPick`).
   */
  reimbursement?: { onPick: () => void };
}) {
  const accounts = useAccounts().data ?? [];
  const membership = useCategorySetMembership().data ?? {};
  const inBook = useInOpenBook();
  /*
   * A shared event's own copies of its categories (`event_category_accounts`) are expense accounts filed in no book.
   * The open book's list already leaves them out once it is read; this keeps them out before it is, and with no book
   * open, so a trip's "Dinners" is never offered as one of this workspace's categories.
   */
  const shareIds = useShareCategoryIds();
  const categoryBooks = useCategoryBooks().data;
  const inOpenBook = (a: AccountRow) => (bookId ? categoryBooks?.[a.id] === bookId : inBook(a)) && !shareIds.has(a.id);
  const [showing, setShowing] = useState<'expense' | 'income'>(kind);
  const [search, setSearch] = useState('');
  // ⌕ in the header opens the search in the tabs' row, the same as Paid with: no field on the list until asked for.
  const [finding, setFinding] = useState(false);
  // A phone's search is the pill at the sheet's foot; the tabs go while it is in use.
  const phone = usePhone();
  const [making, setMaking] = useState(false);
  const set = showing === 'expense' ? setId : null;
  const groups = pickerGroups(accounts, showing, membership, inOpenBook, search, set);
  // An event's set is filed in one workspace's book; opened from another, the list is empty, and says where they are.
  const workspaceOf = useCategoryWorkspaces();
  const setElsewhere = groups.length === 0 && !search.trim() ? setCategoriesElsewhere(accounts, membership, set, inOpenBook, workspaceOf) : null;
  // What a new category may be filed under: the monthly tree's roots of the kind it is showing. A category made here
  // is a monthly one whichever list is open — a set is added to on its own page — so its parents are the tree's.
  const parents = pickerGroups(accounts, showing, membership, inOpenBook).map((group) => group.root);

  const choose = (categoryId: string) => {
    onPick(categoryId);
    onClose();
  };
  // Cashback & rewards, first in the spending list when the money goes back into a credit card; found by its name too.
  const cashbackShown = cardCashback && showing === 'expense' && CARD_CASHBACK.name.toLowerCase().includes(search.trim().toLowerCase());
  // Reimbursement, first in the income list when a workspace pays back; found by its name too.
  const reimbursementShown = !!reimbursement && showing === 'income' && 'reimbursement'.includes(search.trim().toLowerCase());
  // New category is a step this sheet moves to, not a sheet stacked on it.
  const newCategory = useNewCategoryForm({ kind: showing, parents, onCreated: (categoryId) => choose(categoryId) });

  const searchField = (
    <SearchPill
      value={search}
      onChange={setSearch}
      onClose={() => {
        setSearch('');
        setFinding(false);
      }}
      compact
      placeholder="Search"
      label="Search categories"
    />
  );

  if (eventCategories) {
    return (
      <Sheet grouped tall title={title} onClose={onClose}>
        <EventCategoryList categories={eventCategories} value={value ?? ''} onPick={choose} />
      </Sheet>
    );
  }

  // One sheet for the list and for New category, so moving between them keeps whatever detent it was left at.
  const stepBack = () => setMaking(false);
  return (
    <Sheet
      grouped
      tall
      title={making ? (newCategory.choosingLook ? 'Icon and colour' : `New ${showing} category`) : title}
      onClose={making ? (newCategory.choosingLook ? newCategory.closeLook : stepBack) : onClose}
      {...(making
        ? newCategory.choosingLook
          ? // The look is chosen as it is tapped; ✓ and ‹ both return to the form with it.
            { back: { label: `New ${showing} category`, run: newCategory.closeLook }, confirm: { label: 'Done', run: newCategory.closeLook } }
          : { back: { label: title, run: stepBack }, confirm: { label: 'Save', disabled: !newCategory.canSave, run: newCategory.save } }
        : {
            closeHidden: finding,
            heading: lockKind && finding ? searchField : undefined,
            search: { value: search, onChange: setSearch, active: finding, onActive: setFinding, label: 'Search categories' },
            action: (
              <>
                {/* Making the category you meant, when none of the rows is it: in the corner, out of the list's way. */}
                {!finding && !bookId && (
                  <SheetAddButton
                    label="New category"
                    onClick={() => {
                      newCategory.reset();
                      setMaking(true);
                    }}
                  />
                )}
                <SheetSearchButton
                  open={finding}
                  onClick={() => {
                    if (finding) setSearch('');
                    setFinding((was) => !was);
                  }}
                />
              </>
            ),
          })}
    >
      {making ? newCategory.view : (
      <div className="flex flex-col gap-[10px]">
        {header}
        {/* The tabs and the search that replaces them share one fixed 32 px row, so nothing below moves. With no
            tabs (a sheet locked to one kind), the search takes the title's place in the header instead. */}
        {!lockKind && !(phone && finding) && (
          <div className="flex h-8 items-center">
            {finding ? (
              <div className="w-full">{searchField}</div>
            ) : (
              <SegmentedControl
                className="w-full"
                label="Kind"
                segments={[
                  { key: 'expense', label: 'Expense' },
                  { key: 'income', label: 'Income' },
                ]}
                value={showing}
                onChange={(key) => setShowing(key as 'expense' | 'income')}
              />
            )}
          </div>
        )}


        {onNone && !search.trim() && (
          <div className="overflow-hidden rounded-[18px] bg-[var(--ph-surface)]">
            <PickerRow
              testId="category-none"
              icon={<EventCategoryGlyph icon={null} />}
              name="No category"
              chosen={noneChosen}
              separator={false}
              onClick={() => {
                onNone();
                onClose();
              }}
            />
          </div>
        )}

        {cashbackShown && (
          <div className="overflow-hidden rounded-[18px] bg-[var(--ph-surface)]">
            <PickerRow
              testId="category-card-cashback"
              icon={<CardCashbackMark size="row" />}
              name={CARD_CASHBACK.name}
              chosen={!!value && isCardCashbackChoice(value, accounts)}
              separator={false}
              onClick={() => choose(CARD_CASHBACK_CHOICE)}
            />
          </div>
        )}

        {reimbursementShown && (
          <div className="overflow-hidden rounded-[18px] bg-[var(--ph-surface)]">
            <PickerRow
              testId="category-reimbursement"
              icon={<CategoryIcon categoryId={null} accounts={accounts} transfer size="row" />}
              name="Reimbursement"
              chosen={false}
              separator={false}
              onClick={() => {
                onClose();
                reimbursement!.onPick();
              }}
            />
          </div>
        )}

        {groups.map((group) => (
          <CategoryCard key={group.root.id} group={group} accounts={accounts} value={value} onPick={choose} />
        ))}
        {groups.length === 0 && !cashbackShown && !reimbursementShown && (
          <p className="px-1 py-3 text-subheadline text-[var(--ph-ink-3)]">
            {search.trim()
              ? 'Nothing here by that name.'
              : setElsewhere
                ? `This event's categories are in ${setElsewhere}. Open it to record here.`
                : 'No categories in this workspace yet.'}
          </p>
        )}

        {/* The foot: a way of choosing (split the amount) and the way to the whole tree (renaming, archiving, a
            category's code, the sets), in one box of centred rows. Manage closes the sheet on its way. */}
        {!finding && (
          <div className="overflow-hidden rounded-[18px] bg-[var(--ph-surface)] [&>*+*]:border-t-[0.5px] [&>*+*]:border-[var(--ph-hair)]">
            {onSplit && showing === 'expense' && (
              <button
                type="button"
                onClick={onSplit}
                disabled={!!splitRefusal}
                aria-description={splitRefusal ?? undefined}
                title={splitRefusal ?? 'Split between categories'}
                className="ph-focus-inset flex min-h-[46px] w-full items-center justify-center text-body text-[var(--ph-ink)] active:bg-[var(--ph-fill)] disabled:opacity-40"
              >
                Split between categories
              </button>
            )}
            <Link to="/categories" onClick={onClose} className="ph-focus-inset flex min-h-[46px] w-full items-center justify-center text-body text-[var(--ph-ink)] active:bg-[var(--ph-fill)]">
              Manage categories
            </Link>
          </div>
        )}

      </div>
      )}
    </Sheet>
  );
}
