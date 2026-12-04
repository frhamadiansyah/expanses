import type { BudgetLine } from '@expanses/core';
import { ChevronDown, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../../ui';
import { type GroupChild, iconTint, RowIcon, type TreePlace, TreeLines, TreeStem } from '../../ui/native';
import { NESTED_ICON, ROW_ICON, ROW_ICON_GAP, ROW_PAD_X, ROW_PAD_Y, rowHeight, TAP } from '../../ui/native/metrics';
import { type BudgetGroup } from './budget-tree';
import { toggleBudgetFold } from './budget-fold';

/*
 * Budget tree B's rows (owner, 27 Nov 2026; mockup section 2): one list, each parent a small grey heading with its
 * icon, its budgeted sub-categories under it. Tree lines join them (owner, 28 Nov 2026, mockup section 20 — the "no
 * elbow" of 27 Nov is gone): the Assets page's thin line drops from under an open parent's icon and turns into each
 * sub-category. Sub-categories show their own icons (owner, 28 Nov 2026, 2026-11-28-subcategory-icons.html 2b), laid out
 * as the Assets page's tree children and the category picker's: a 24 px icon on the parent name's edge, the name past
 * it, the line turning in at the row's middle — the icon's centre, a two-line Spending row's too, as on Assets — and
 * ending before the icon; the hairline under an open parent from the parent's name, those between sub-categories from
 * theirs. Every row is two lines in the Cashflow "Against budget" style: the name and the figure in the row title's style,
 * then two grey parts in the subtitle's style. The › or ⌄ stands in one column at the right, so every figure ends on
 * the same edge, open or folded.
 */

type Mark = { icon: ReactNode; colour: string };

/** Where a name starts: past the row's padding, the icon and its gap. A sub-category's icon stands here. */
const NAME_EDGE = ROW_PAD_X + ROW_ICON + ROW_ICON_GAP;
/** Where a sub-category's name starts: past its own 24 px icon and the gap. */
const CHILD_NAME_EDGE = NAME_EDGE + NESTED_ICON + ROW_ICON_GAP;
/** The right-hand column the › and ⌄ stand in, and the gap before it. */
const COLUMN = 14;
const COLUMN_GAP = 8;
const LINES = 'grid items-baseline';
const LINE_COLUMNS = { gridTemplateColumns: `minmax(0,1fr) auto ${COLUMN}px`, columnGap: COLUMN_GAP } as const;
/**
 * Line 1: the name and the figure alike, in the type of Cashflow's Against budget rows (owner, 27 Nov 2026: "i like the
 * gauge better"): 14 px, medium, ink.
 */
const LINE_1 = 'text-subheadline leading-[20px] font-medium text-[var(--ph-ink)]';
/** Line 2: both parts in the gauge rows' grey: 12 px. */
const LINE_2 = 'text-footnote leading-[16px] text-[var(--ph-ink-3)]';

/** What one two-line row says. */
export interface TreeRowText {
  title: string;
  /** Line 1's right: the figure alone. */
  figure: string;
  /** A grey line under the name before line 2, for a budget by days or weeks: how it repeats. */
  extra?: string | null;
  /** Line 2, left and right. */
  under: string;
  aside: string;
  /** Line 2's right in the palette's good ink: a yearly budget paid (owner, 3 Dec 2026). */
  asideGood?: boolean;
  /** The words a screen reader hears for the row. */
  label: string;
  /** On the Plan tab: the figure is the average month of a budget that is not plain monthly, marked ≈ before it. */
  approx?: boolean;
  /**
   * A one-line row's small lines under its name (the Plan tab's Fixed budget, owner 3 Dec 2026): grey, or red for a bill
   * above its budget (`over`).
   */
  notes?: readonly { text: string; over: boolean }[];
}

/** Line 1's figure, with a small grey ≈ just before it for an average month; the figure keeps the one right edge. */
function Figure({ text }: { text: TreeRowText }) {
  return (
    <span className="tabular whitespace-nowrap" data-testid="budget-figure">
      {text.approx && (
        <span aria-hidden className="mr-[4px] text-footnote font-normal text-[var(--ph-ink-3)]" data-testid="budget-approx">
          ≈
        </span>
      )}
      {text.figure}
    </span>
  );
}

/**
 * A row on one line (the Plan tab, owner 27 Nov 2026, 5.2iii): the name, the figure, the column. `value` stands in for
 * the figure where a list says something else at the right end (＋ Add a budget's budget / last month / —).
 */
function OneLine({ text, trail, testId, value }: { text: TreeRowText; trail: ReactNode; testId?: string; value?: ReactNode }) {
  return (
    <span className={cx(LINES, LINE_1, 'min-w-0 flex-1')} style={LINE_COLUMNS}>
      <span className="truncate" data-testid={testId ? `${testId}-name` : undefined}>
        {text.title}
      </span>
      {value ?? <Figure text={text} />}
      <Column>{trail}</Column>
      {text.notes?.map((note) => (
        <span
          key={note.text}
          className={cx('mt-[2px] text-footnote leading-[16px] font-normal', note.over ? 'text-[var(--ph-alarm)]' : 'text-[var(--ph-ink-3)]')}
          style={{ gridColumn: '1 / 3' }}
          data-testid={testId ? `${testId}-${note.over ? 'over' : 'setting'}` : undefined}
        >
          {note.text}
        </span>
      ))}
    </span>
  );
}

/** A row's hairline: from the names' edge, or `left` (a sub-category's own name, past its icon). */
function Separator({ position, left = NAME_EDGE }: GroupChild & { left?: number }) {
  if (!position?.separator) return null;
  return <span aria-hidden className="pointer-events-none absolute top-0 bg-[var(--ph-hair)]" style={{ height: 0.5, left, right: ROW_PAD_X }} />;
}

function Column({ children }: { children?: ReactNode }) {
  return (
    <span aria-hidden className="flex items-center justify-center self-center text-body leading-none text-[var(--ph-chevron)]">
      {children}
    </span>
  );
}

function TwoLines({ text, trail, testId }: { text: TreeRowText; trail: ReactNode; testId?: string }) {
  return (
    <span className="block min-w-0 flex-1 text-left">
      <span className={cx(LINES, LINE_1)} style={LINE_COLUMNS}>
        <span className="truncate" data-testid={testId ? `${testId}-name` : undefined}>
          {text.title}
        </span>
        <Figure text={text} />
        <Column>{trail}</Column>
      </span>
      {text.extra && (
        <span className={cx('mt-[2px] block truncate', LINE_2)} style={{ paddingRight: COLUMN + COLUMN_GAP }} data-testid="budget-repeat">
          {text.extra}
        </span>
      )}
      <span className={cx(LINES, LINE_2, 'mt-[2px]')} style={LINE_COLUMNS} data-testid="budget-under">
        <span className="tabular truncate">{text.under}</span>
        <span className={cx('tabular whitespace-nowrap', text.asideGood && 'font-semibold text-[var(--mean-good-ink)]')}>{text.aside}</span>
        <span />
      </span>
    </span>
  );
}

const ROW_SHELL = 'ph-focus-inset relative flex w-full items-center bg-transparent text-left';

/** The fold column of a parent's own budget row: whether what is under it is open, and the button's words. */
export interface RowFold {
  open: boolean;
  onToggle: () => void;
  testId: string;
}

/**
 * A budget row: two lines and a ›, opening the budget's sheet. A top-level one leads with its icon.
 *
 * With `fold` it is a parent with a budget of its own and budgets under it (owner, 3b, 27 Nov 2026): the row is the
 * group's head, and its right-hand column — ⌄ open, › folded — is a button of its own that folds what is under it,
 * 44 px wide at the row's edge. It sits beside the row's button, never inside it, so the name and figures still open
 * the sheet as on any row. Open, the tree line starts under its icon.
 *
 * With `tree` it is a sub-category under an open parent, its `mark` the smaller icon on the parent name's edge: the tree
 * line turns into it at its middle, ending before the icon; its hairline starts at its own name, or — the first one,
 * under the parent — at the parent's. With `stem` a
 * top-level row with sub-category rows under it that do not fold (＋ Add a budget's tree) starts that line too.
 */
export function BudgetTreeRow({
  text,
  mark,
  onOpen,
  testId,
  fold,
  position,
  oneLine = false,
  tree,
  stem = false,
  value,
}: GroupChild & {
  text: TreeRowText;
  mark?: Mark | null;
  onOpen: () => void;
  testId: string;
  fold?: RowFold;
  oneLine?: boolean;
  tree?: TreePlace;
  stem?: boolean;
  /** A one-line row's right end in place of its figure. */
  value?: ReactNode;
}) {
  const trail = fold ? fold.open ? <ChevronDown size={15} strokeWidth={2.4} /> : '›' : '›';
  // A top-level row's icon stands at the row's padding; a sub-category's, or a sub-category's name without one, at the
  // parent's name edge.
  const start = mark && !tree ? ROW_PAD_X : NAME_EDGE;
  const row = (
    <button
      type="button"
      onClick={onOpen}
      // No label: the row's own words are its name (＋ Add a budget's rows, whose right end says what it is).
      aria-label={text.label || undefined}
      data-testid={testId}
      className={ROW_SHELL}
      style={{
        gap: ROW_ICON_GAP,
        minHeight: oneLine ? TAP : rowHeight(true),
        padding: oneLine ? `8px ${ROW_PAD_X}px 8px ${start}px` : `${ROW_PAD_Y}px ${ROW_PAD_X}px ${ROW_PAD_Y}px ${start}px`,
      }}
    >
      {!fold && <Separator position={position} left={tree && mark && !tree.first ? CHILD_NAME_EDGE : NAME_EDGE} />}
      {tree && <TreeLines depth={1} tree={tree} />}
      {(fold?.open || stem) && mark && <TreeStem depth={0} iconSize={ROW_ICON} />}
      {mark && (
        <RowIcon tint={iconTint(mark.colour)} size={tree ? NESTED_ICON : ROW_ICON}>
          {mark.icon}
        </RowIcon>
      )}
      {oneLine ? <OneLine text={text} trail={trail} testId={testId} value={value} /> : <TwoLines text={text} trail={trail} testId={testId} />}
    </button>
  );
  if (!fold) return row;
  return (
    <div className="relative">
      <Separator position={position} />
      {row}
      <button
        type="button"
        onClick={fold.onToggle}
        aria-expanded={fold.open}
        aria-label={`${fold.open ? 'Fold' : 'Open'} ${text.title}`}
        data-testid={fold.testId}
        className="ph-focus-inset absolute top-0 right-0 bottom-0 bg-transparent"
        style={{ width: TAP }}
      />
    </div>
  );
}

/**
 * A parent's heading, a button that folds or opens it. Open: the grey name and ⌄, nothing else, and the tree line
 * starting under its icon. Folded: the parent's own two lines, its › on line 1 in the column.
 */
export function BudgetHeading({
  root,
  mark,
  folded,
  text,
  testId,
  position,
  oneLine = false,
  onToggle = () => toggleBudgetFold(root.id),
}: GroupChild & { root: Pick<BudgetLine, 'id' | 'name'>; mark: Mark; folded: boolean; text: TreeRowText; testId: string; oneLine?: boolean; /** Another fold than the budgeted list's ("No budget yet"). */ onToggle?: () => void }) {
  // Spending (owner, 27 Nov 2026): one line, open or folded — the name, the sum left, ⌄ or ›; nothing moves on a fold.
  if (oneLine) {
    return (
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!folded}
        aria-label={text.label}
        data-testid={testId}
        className={ROW_SHELL}
        style={{ gap: ROW_ICON_GAP, minHeight: TAP, padding: `8px ${ROW_PAD_X}px` }}
      >
        <Separator position={position} />
        {!folded && <TreeStem depth={0} iconSize={ROW_ICON} />}
        <RowIcon tint={iconTint(mark.colour)} size={ROW_ICON}>
          {mark.icon}
        </RowIcon>
        <span className={cx(LINES, LINE_1, 'min-w-0 flex-1')} style={LINE_COLUMNS}>
          <span className="truncate" data-testid={`${testId}-name`}>
            {root.name}
          </span>
          <span className="tabular whitespace-nowrap" data-testid="budget-figure">
            {text.figure}
          </span>
          <Column>{folded ? '›' : <ChevronDown size={15} strokeWidth={2.4} className="text-[var(--ph-chevron)]" />}</Column>
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!folded}
      aria-label={folded ? text.label : root.name}
      data-testid={testId}
      className={ROW_SHELL}
      style={{
        gap: ROW_ICON_GAP,
        minHeight: folded ? rowHeight(true) : TAP,
        padding: folded ? `${ROW_PAD_Y}px ${ROW_PAD_X}px` : `8px ${ROW_PAD_X}px`,
      }}
    >
      <Separator position={position} />
      {!folded && <TreeStem depth={0} iconSize={ROW_ICON} />}
      <RowIcon tint={iconTint(mark.colour)} size={ROW_ICON}>
        {mark.icon}
      </RowIcon>
      {folded ? (
        <TwoLines text={text} trail={'›'} testId={testId} />
      ) : (
        <span className={cx(LINES, 'min-w-0 flex-1')} style={LINE_COLUMNS}>
          {/* One heading style, open or folded (owner, 27 Nov 2026): the name in line 1's type; only the figures come and go. */}
          <span className={cx('truncate', LINE_1)} data-testid={`${testId}-name`}>
            {root.name}
          </span>
          <span />
          <Column>
            <ChevronDown size={15} strokeWidth={2.4} className="text-[var(--ph-chevron)]" />
          </Column>
        </span>
      )}
    </button>
  );
}

/**
 * The tree as a group's rows. A parent with no budget of its own is a grey heading over its budgets; one with its own
 * budget is that budget's row, its fold column folding the budgets under it (3b); one whose only budget is its own is
 * that one row, nothing to fold. `rowText` says what a budget row reads, `foldedText` what a folded grey heading does.
 */
export function budgetTreeRows({
  groups,
  folded,
  markOf,
  rowText,
  foldedText,
  rowTestId,
  onOpen,
  oneLineHeadings = false,
  oneLineRows = false,
}: {
  /** Parent headings on one line, open or folded (Spending, Plan). */
  oneLineHeadings?: boolean;
  /** Every budget row on one line too (Plan, owner 27 Nov 2026, 5.2iii). */
  oneLineRows?: boolean;
  groups: readonly BudgetGroup[];
  folded: ReadonlySet<string>;
  markOf: (id: string) => Mark;
  rowText: (line: BudgetLine) => TreeRowText;
  foldedText: (group: BudgetGroup) => TreeRowText;
  rowTestId: (line: BudgetLine) => string;
  onOpen: (id: string) => void;
}): ReactNode[] {
  return groups.flatMap((group) => {
    const { root } = group;
    const mark = markOf(root.id);
    const shut = folded.has(root.id);
    const under = (lines: readonly BudgetLine[]) =>
      shut
        ? []
        : lines.map((line, index) => (
            <BudgetTreeRow
              key={line.id}
              text={rowText(line)}
              mark={markOf(line.id)}
              onOpen={() => onOpen(line.id)}
              testId={rowTestId(line)}
              oneLine={oneLineRows}
              tree={{ first: index === 0, last: index === lines.length - 1 }}
            />
          ));
    if (group.single) {
      return [<BudgetTreeRow key={root.id} text={rowText(root)} mark={mark} onOpen={() => onOpen(root.id)} testId={rowTestId(root)} oneLine={oneLineRows} />];
    }
    if (group.own) {
      // Its own figure, open or folded: the budgets under it are inside it, never added to it.
      const fold: RowFold = { open: !shut, onToggle: () => toggleBudgetFold(root.id), testId: `budget-group-${root.name}` };
      return [<BudgetTreeRow key={root.id} text={rowText(root)} mark={mark} onOpen={() => onOpen(root.id)} testId={rowTestId(root)} fold={fold} oneLine={oneLineRows} />, ...under(group.lines.slice(1))];
    }
    const heading = <BudgetHeading key={`group-${root.id}`} root={root} mark={mark} folded={shut} text={foldedText(group)} testId={`budget-group-${root.name}`} oneLine={oneLineHeadings} />;
    return [heading, ...under(group.lines)];
  });
}

/**
 * A Plan row that is no budget — a debt payment, a goal (owner, 27 Nov 2026): the budget rows' one line, the same type,
 * height and padding, its icon where a top-level budget has its own, the figure alone and ›. What it is a month of is
 * said to a screen reader only, as on a budget row.
 */
export function PlanLineRow({ title, figure, mark, label, testId, onOpen, position }: GroupChild & { title: string; figure: string; mark: Mark; label: string; testId: string; onOpen: () => void }) {
  return <BudgetTreeRow text={{ title, figure, under: '', aside: '', label }} mark={mark} onOpen={onOpen} testId={testId} position={position} oneLine />;
}

/** A Plan row with nothing to open — "None this month" — in the same one-line type, at the name's edge. */
export function PlanNoteRow({ text, testId, position }: GroupChild & { text: string; testId?: string }) {
  return (
    <div className="relative flex w-full items-center" style={{ minHeight: TAP, padding: `8px ${ROW_PAD_X}px` }} data-testid={testId}>
      <Separator position={position} />
      <span className={cx(LINE_1, 'truncate')}>{text}</span>
    </div>
  );
}

/**
 * The list's last row, "＋ Add budget": the ＋ in the tint inside a row's grey 28 px circle, where a category's icon
 * stands (owner, 28 Nov 2026), and the words in the one-line type in the tint on the names' edge; the whole row a
 * button, no tree line.
 */
export function PlanAddRow({ text, label, testId, onClick, position }: GroupChild & { text: string; label: string; testId: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} data-testid={testId} className={ROW_SHELL} style={{ gap: ROW_ICON_GAP, minHeight: TAP, padding: `8px ${ROW_PAD_X}px` }}>
      <Separator position={position} />
      <RowIcon tint={{ background: 'var(--ph-fill)', foreground: 'var(--ph-tint)' }} size={ROW_ICON}>
        <Plus size={17} strokeWidth={2.4} aria-hidden />
      </RowIcon>
      <span className="truncate text-subheadline leading-[20px] font-medium text-[var(--ph-tint)]">{text}</span>
    </button>
  );
}
