import type { ReactNode } from 'react';
import { useRemembered } from '../../lib/page-memory';
import { cx } from '../index';
import { RowIcon } from './InsetList';
import { NESTED_ICON, nestedPad, ROW_ICON, ROW_ICON_GAP, ROW_PAD_X, ROW_PAD_Y, rowHeight, TAP } from './metrics';
import { type TreePlace, TreeLines, TreeStem } from './TreeLines';

/**
 * Primitive 11: the drawer — a line that folds the rows of one kind away, and says how many there are and what they
 * come to.
 *
 * A list of everything you own is as long as the accounts you have opened, and the answer to "what do I have" is
 * usually a handful of types rather than a page of names. So a list folds itself by what each thing *is* — current
 * accounts with current accounts — and the drawer carries the arithmetic that type comes to, so nothing has to be
 * opened to read the shape of it.
 *
 * Drawn on the kit's own padding, height, hairline and inks: the same shape to the eye as the rows it hides, and the
 * whole line is the target, because a drawer that opens only when its words are hit is a drawer a thumb misses.
 *
 * The chevron is the kit's own, turned over — along when the drawer is shut, down when it is open — because a drawer
 * whose state is only in its contents is a drawer nobody can tell the state of.
 */

/**
 * Which drawers are open, by key, and shut to begin with.
 *
 * The point of folding a list away is that the answer to "what have I got" is a handful of kinds, and a drawer that
 * opens itself is that answer hidden again. The key is the caller's, because a page with two columns of drawers needs
 * one that is unique across both — `group:kind` rather than `kind`.
 */
export function useDrawers(initiallyOpen: Iterable<string> = [], remembered?: string) {
  // Shut unless the caller already knows what was asked for: a box tapped on the chart above is a drawer asked open.
  // With a `remembered` name the open set comes back when this history entry is returned to (Back from a row's page).
  const [open, setOpen] = useRemembered<ReadonlySet<string>>(remembered, () => new Set(initiallyOpen));
  const toggle = (key: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return { open, toggle };
}

export function Drawer({
  icon,
  label,
  under,
  figure,
  open,
  separator = false,
  depth = 0,
  testId,
  onToggle,
  stem = false,
  tree,
  tight = false,
}: {
  /** The kind's own glyph, in the circle a row draws one in, so a drawer and the rows under it line up. */
  icon?: ReactNode;
  /** The kind of thing inside: "Current account", "Credit card", "Time deposit". */
  label: string;
  /** What is inside, counted: "3 accounts". Left off where the count says nothing — two credit cards, one card. */
  under?: ReactNode;
  /** What the rows inside come to. The figure's own shape, drawn by the caller who knows what it is made of. */
  figure?: ReactNode;
  open: boolean;
  /**
   * Whether a hairline belongs above this line, which only a caller with siblings knows. `'name'`: a child under an open
   * parent, whose line starts where its name does, as the rows' lines under a parent do (`CHILD_ROW`).
   */
  separator?: boolean | 'name';
  /** How many levels down a tree the drawer sits: a section's kinds are one, under the section's name. */
  depth?: number;
  testId?: string;
  onToggle: () => void;
  /** Open with rows under it drawn as its children: the tree line starts below this drawer's icon. */
  stem?: boolean;
  /** Itself a child in an open tree (a section's kind): its place on the tree line. */
  tree?: TreePlace;
  /** A one-line row 44 pt tall (8 pt above and below the circle) rather than 60: the phone's Net worth lists. */
  tight?: boolean;
}) {
  // One line beside a circle: 8 pt above and below it makes 44. With a count under the name the row is taller and keeps 11.
  const padY = tight && icon && under === undefined ? (TAP - (depth > 0 ? NESTED_ICON : ROW_ICON)) / 2 : ROW_PAD_Y;
  return (
    <div className="relative">
      {separator && (
        <span
          aria-hidden
          data-testid="row-line"
          className="pointer-events-none absolute top-0 z-10 bg-[var(--ph-hair)]"
          style={{ height: 0.5, left: nestedPad(depth) + (separator === 'name' && icon && !tree?.first ? (depth > 0 ? NESTED_ICON : ROW_ICON) + ROW_ICON_GAP : 0), right: ROW_PAD_X }}
        />
      )}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        data-testid={testId}
        className="ph-focus-inset relative flex w-full items-center gap-[10px] text-left"
        style={{ minHeight: tight ? rowHeight(under !== undefined) : rowHeight(true), padding: `${padY}px ${ROW_PAD_X}px ${padY}px ${nestedPad(depth)}px` }}
      >
        {icon && <RowIcon size={depth > 0 ? NESTED_ICON : undefined}>{icon}</RowIcon>}
        {/* The tree line's start: from under the icon to the foot of the row, where the first child picks it up. */}
        {stem && icon && <TreeStem depth={depth} iconSize={depth > 0 ? NESTED_ICON : ROW_ICON} />}
        {tree && depth > 0 && <TreeLines depth={depth} tree={tree} />}
        <span className="min-w-0 flex-1">
          {/* 15 px, as the rows inside it are, the top of a tree in medium weight; a long kind's name ("Other cash
              equivalents") takes a second line rather than being cut short beside its figure. */}
          <span className={cx('line-clamp-2 block text-subheadline leading-[20px] text-[var(--ph-ink)]', depth === 0 && 'font-medium')}>{label}</span>
          {under !== undefined && <span className="mt-[2px] block truncate text-footnote leading-[16px] text-[var(--ph-ink-3)]">{under}</span>}
        </span>
        {figure !== undefined && (
          <span className="tabular shrink-0 text-subheadline leading-[20px] whitespace-nowrap text-[var(--ph-ink)]">{figure}</span>
        )}
        <span aria-hidden className={cx('shrink-0 text-body leading-none text-[var(--ph-chevron)]', open && 'rotate-90')}>
          {'›'}
        </span>
      </button>
    </div>
  );
}
