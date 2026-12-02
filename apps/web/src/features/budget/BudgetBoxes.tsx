import type { BudgetLine } from '@expanses/core';
import { ChevronDown, ChevronRight, TriangleAlert } from 'lucide-react';
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { cx } from '../../ui';
import { capFor, pieceGap, ringWidth, useChartShape } from '../../ui/chart-shape';
import { GROUP_GAP, GROUP_RADIUS, iconTint, PanelHeader, RowIcon } from '../../ui/native';
import { overDark, overShareOf, UseBar } from './budget-rows';
import { boxFigure, boxLines, budgetCount, ringDash } from './budget-boxes';
import { toggleBudgetFold } from './budget-fold';
import { type BudgetGroup, sumsOf } from './budget-tree';
import type { TreeRowText } from './BudgetTree';

/*
 * The Spending tab's "Budgeted" section as parent boxes, two to a row (owner, 28 Nov 2026, C6e in
 * docs/mockups/2026-11-28-budget-spending-tiles.html). Each box: a strip in a light tint of the parent's colour with its
 * icon on a white circle and its name, which folds the box; what is left with "of …" under it and a ring in the
 * category's colour (the whole ring in that colour with a triangle once over); then each budget under the parent as a
 * short line with a thin bar in its own category's colour. No green or red for fine or over (owner, 28 Nov 2026, S3c):
 * over is the triangle, the "−" figure and "…% of …". The box's figure is the parent's own budget when it has one —
 * those under it are inside it — else the sum of its budgets. The fold is Plan's too.
 */

type Mark = { icon: ReactNode; colour: string };

const PAD_X = 10;
/** The ring: no taller than the two lines beside it. */
const RING = 34;
const RING_R = 14;
/** The ring's thickness in Pills; Thin draws it thinner (chart shape). */
const PILLS_RING_W = 3.5;
/** The strip's small white icon circle and the glyph in it. */
const STRIP_ICON = 22;
const STRIP_GLYPH = 13;

/** The over triangle inside the ring: about 70% of the 14px it was (owner, 1 Dec 2026). */
const RING_TRIANGLE = 10;
/** The gap at the budget's end on an over ring, each side, in the ring's units, in Pills; a hairline in Thin. */
const PILLS_RING_GAP = 1.6;

/**
 * The share in the ring, or once over a warning triangle in the share's own grey (ink-3, never red; owner, 28 Nov 2026).
 * Over, the ring is the category's colour up to where the budget ended, a small gap, then the part over in the same
 * colour, darker (owner, 1 Dec 2026, O1); with no budget to end at, all of it in the category's colour (S3c).
 */
function Ring({ fraction, percent, over, limit, colour }: { fraction: number; percent: string; over: boolean; limit: number | null; colour: string }) {
  const centre = RING / 2;
  const round = 2 * Math.PI * RING_R;
  const upTo = (limit ?? 1) * round;
  // The device's chart shape: Thin is a thinner ring with a square end and a hairline gap at the budget's end.
  const shape = useChartShape();
  const ringW = ringWidth(shape, PILLS_RING_W);
  const gap = pieceGap(shape, PILLS_RING_GAP);
  return (
    <span aria-hidden className="relative block shrink-0" style={{ width: RING, height: RING }} data-testid="box-ring" data-over={over || undefined} data-shape={shape}>
      <svg viewBox={`0 0 ${RING} ${RING}`} width={RING} height={RING} className="block -rotate-90">
        {over && limit === 0 ? (
          // Nothing budgeted: all of the ring is the part over, no gap (owner review, 1 Dec 2026).
          <circle cx={centre} cy={centre} r={RING_R} fill="none" stroke={overDark(colour)} strokeWidth={ringW} data-testid="box-ring-past" />
        ) : over && limit !== null ? (
          <>
            <circle cx={centre} cy={centre} r={RING_R} fill="none" stroke={colour} strokeWidth={ringW} strokeDasharray={`${Math.max(0, upTo - gap)} ${round}`} data-testid="box-ring-full" />
            <circle
              cx={centre}
              cy={centre}
              r={RING_R}
              fill="none"
              stroke={overDark(colour)}
              strokeWidth={ringW}
              strokeDasharray={`${Math.max(0, round - upTo - gap)} ${round}`}
              strokeDashoffset={-upTo}
              data-testid="box-ring-past"
            />
          </>
        ) : over ? (
          <circle cx={centre} cy={centre} r={RING_R} fill="none" stroke={colour} strokeWidth={ringW} data-testid="box-ring-full" />
        ) : (
          <>
            <circle cx={centre} cy={centre} r={RING_R} fill="none" stroke="var(--ph-track)" strokeWidth={ringW} />
            {fraction > 0 && (
              <circle cx={centre} cy={centre} r={RING_R} fill="none" stroke={colour} strokeWidth={ringW} strokeLinecap={capFor(shape)} strokeDasharray={ringDash(fraction, RING_R)} data-testid="box-ring-used" />
            )}
          </>
        )}
      </svg>
      <span className="absolute inset-0 flex items-center justify-center">
        {over ? (
          // Smaller and thinner (owner, 1 Dec 2026): about 70% of the old 14px, a fine line.
          <TriangleAlert size={RING_TRIANGLE} strokeWidth={1.8} className="text-[var(--ph-ink-3)]" data-testid="box-ring-triangle" />
        ) : (
          // Small and regular in the grey (owner, 28 Nov 2026), a clear step smaller again (1 Dec 2026: about three
          // quarters of 8.5px), centred well clear of the ring's inner edge: "100%" a size down.
          <span className={cx('tabular leading-none font-normal text-[var(--ph-ink-3)]', percent.length > 3 ? 'text-[5.5px] tracking-[-0.02em]' : 'text-[6.5px] tracking-[-0.01em]')} data-testid="box-ring-percent">
            {percent}
          </span>
        )}
      </span>
    </span>
  );
}

/** The figure row's two lines: what is left (a "−" when over), and "of …" or, once over, "…% of …". */
function FigureLines({ figure, ofLine }: { figure: string; ofLine: string }) {
  return (
    <span className="block min-w-0 flex-1 text-left whitespace-nowrap">
      <span className="tabular block truncate text-body leading-[20px] font-semibold text-[var(--ph-ink)]" data-testid="budget-figure">
        {figure}
      </span>
      <span className="tabular block truncate text-smallest leading-[14px] text-[var(--ph-ink-3)]" data-testid="box-of">
        {ofLine}
      </span>
    </span>
  );
}

/** The parent's glyph at the strip's smaller size. */
function stripGlyph(icon: ReactNode): ReactNode {
  return isValidElement(icon) ? cloneElement(icon as ReactElement<{ size?: number }>, { size: STRIP_GLYPH }) : icon;
}

/** `fold` is set on a box that folds: a chevron at the end, › when folded, ⌄ when open (owner, 2 Dec 2026, A). */
function Strip({ mark, name, fold }: { mark: Mark; name: string; fold?: 'folded' | 'open' }) {
  return (
    <>
      <RowIcon tint={{ background: 'var(--ph-surface)', foreground: mark.colour }} size={STRIP_ICON}>
        {stripGlyph(mark.icon)}
      </RowIcon>
      <span className="min-w-0 flex-1 truncate text-left text-footnote leading-[18px] font-semibold text-[var(--ph-ink)]">{name}</span>
      {fold === 'folded' && <ChevronRight size={16} aria-hidden className="shrink-0 text-[var(--ph-ink-3)]" data-testid="budget-chevron" data-direction="right" />}
      {fold === 'open' && <ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--ph-ink-3)]" data-testid="budget-chevron" data-direction="down" />}
    </>
  );
}

const STRIP_CLASS = 'flex w-full items-center gap-[6px]';
const stripStyle = (colour: string) => ({ background: iconTint(colour).background, padding: `8px ${PAD_X}px`, minHeight: 38 });
const FIGURE_CLASS = 'flex w-full items-center gap-[6px]';

/** One budget under the parent: its name and what is left on one line, a thin bar under them. */
function BoxLine({ line, text, colour, onOpen, testId }: { line: BudgetLine; text: TreeRowText; colour: string; onOpen: () => void; testId: string }) {
  const sums = sumsOf([line]);
  const over = sums.leftMinor < 0;
  const share = over && sums.capMinor <= 0 ? Number.POSITIVE_INFINITY : overShareOf(sums.spentMinor, sums.capMinor);
  return (
    <button type="button" onClick={onOpen} aria-label={text.label} data-testid={testId} className="ph-focus-inset block w-full bg-transparent pt-[9px] text-left">
      <span className="flex items-baseline justify-between gap-[4px] text-footnote leading-[16px]">
        <span className="min-w-0 truncate text-[var(--ph-ink-2)]">{text.title}</span>
        <span className="tabular shrink-0 font-semibold whitespace-nowrap text-[var(--ph-ink)]" data-testid="budget-figure">
          {text.figure}
        </span>
      </span>
      <span className="mt-[3px] block">
        {/* The line's own category colour, fine or over: past its budget the part over darker and striped (O1). */}
        <UseBar share={share} height={3} colour={colour} />
      </span>
    </button>
  );
}

function BudgetBox({
  group,
  folded,
  markOf,
  format,
  rowText,
  groupText,
  onOpen,
}: {
  group: BudgetGroup;
  folded: boolean;
  markOf: (id: string) => Mark;
  format: (minor: number) => string;
  rowText: (line: BudgetLine) => TreeRowText;
  groupText: (group: BudgetGroup) => TreeRowText;
  onOpen: (id: string) => void;
}) {
  const { root } = group;
  const mark = markOf(root.id);
  const text = groupText(group);
  const figure = boxFigure(sumsOf(group.outer), format);
  const lines = boxLines(group);
  const ring = <Ring fraction={figure.fraction} percent={figure.percent} over={figure.over} limit={figure.limit} colour={mark.colour} />;
  const card = 'overflow-hidden bg-[var(--ph-surface)]';

  // The parent's budget with nothing under it: the whole box opens its sheet.
  if (lines.length === 0) {
    return (
      <div className={card} style={{ borderRadius: GROUP_RADIUS }} data-testid={`budget-box-${root.name}`}>
        <button type="button" onClick={() => onOpen(root.id)} aria-label={text.label} data-testid={`line-${root.name}`} className="ph-focus-inset block w-full bg-transparent text-left">
          <span className={STRIP_CLASS} style={stripStyle(mark.colour)}>
            <Strip mark={mark} name={root.name} />
          </span>
          <span className={FIGURE_CLASS} style={{ padding: `8px ${PAD_X}px 11px` }}>
            <FigureLines figure={text.figure} ofLine={figure.ofLine} />
            {ring}
          </span>
        </button>
      </div>
    );
  }

  const figureRow = group.own ? (
    // A parent with its own budget: what is left is that budget's, and tapping it opens its sheet.
    <button
      type="button"
      onClick={() => onOpen(root.id)}
      aria-label={text.label}
      data-testid={`line-${root.name}`}
      className={cx(FIGURE_CLASS, 'ph-focus-inset bg-transparent')}
      style={{ padding: `8px ${PAD_X}px ${folded ? 11 : 2}px` }}
    >
      <FigureLines figure={text.figure} ofLine={figure.ofLine} />
      {ring}
    </button>
  ) : (
    <div className={FIGURE_CLASS} style={{ padding: `8px ${PAD_X}px ${folded ? 11 : 2}px` }} aria-label={text.label} role="group">
      <FigureLines figure={text.figure} ofLine={figure.ofLine} />
      {ring}
    </div>
  );

  return (
    <div className={card} style={{ borderRadius: GROUP_RADIUS }} data-testid={`budget-box-${root.name}`}>
      <button
        type="button"
        onClick={() => toggleBudgetFold(root.id)}
        aria-expanded={!folded}
        aria-label={`${root.name}, ${budgetCount(lines.length)}`}
        data-testid={`budget-group-${root.name}`}
        className={cx(STRIP_CLASS, 'ph-focus-inset')}
        style={stripStyle(mark.colour)}
      >
        <Strip mark={mark} name={root.name} fold={folded ? 'folded' : 'open'} />
      </button>
      {figureRow}
      {!folded && (
        <div style={{ padding: `0 ${PAD_X}px 11px` }}>
          {lines.map((line) => (
            <BoxLine key={line.id} line={line} text={rowText(line)} colour={markOf(line.id).colour} onOpen={() => onOpen(line.id)} testId={`line-${line.name}`} />
          ))}
        </div>
      )}
    </div>
  );
}

/** The "Budgeted" boxes: one per parent, in the category list's order, two to a row. */
export function BudgetBoxes({
  groups,
  folded,
  markOf,
  format,
  rowText,
  groupText,
  onOpen,
}: {
  groups: readonly BudgetGroup[];
  folded: ReadonlySet<string>;
  markOf: (id: string) => Mark;
  /** A figure without its currency, as the rows write it. */
  format: (minor: number) => string;
  /** A budget line's name, its figure (what is left) and the words a screen reader hears. */
  rowText: (line: BudgetLine) => TreeRowText;
  /** The box's figure and words: the parent's own budget, or the sum of those under it. */
  groupText: (group: BudgetGroup) => TreeRowText;
  onOpen: (id: string) => void;
}) {
  return (
    <section className="w-full md:max-w-2xl" style={{ marginBottom: GROUP_GAP }} data-testid="budget-boxes">
      <PanelHeader title="Budgeted" />
      <div className="grid items-start" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 9 }}>
        {groups.map((group) => (
          <BudgetBox
            key={group.root.id}
            group={group}
            folded={folded.has(group.root.id)}
            markOf={markOf}
            format={format}
            rowText={rowText}
            groupText={groupText}
            onOpen={onOpen}
          />
        ))}
      </div>
    </section>
  );
}
