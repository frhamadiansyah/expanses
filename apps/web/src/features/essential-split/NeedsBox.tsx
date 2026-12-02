import { capsByNeed, formatMinor, monthPeriod, needsPlan, notSpentYet } from '@expanses/core';
import type { BudgetSheetResult } from '@expanses/db';
import { useNavigate } from '@tanstack/react-router';
import { cx, Money } from '../../ui';
import { barRadius, barThickness, useChartShape } from '../../ui/chart-shape';
import { type GroupChild, InsetGroup } from '../../ui/native';
import { OverFill } from '../budget/budget-rows';
import { useMonthStart } from '../workspaces/queries';
import { useEssentialSplit, useResolvedNeeds } from './queries';
import { apartRow, type NeedsBoxRow, needsBoxRows, notSpentName, signedMoney, type SplitApartRow, SPLIT_TITLE } from './split-view';

function Rows({
  rows,
  currency,
  apart,
  notSpent,
  label,
  onOpen,
}: GroupChild & { rows: readonly NeedsBoxRow[]; currency: string; apart: SplitApartRow | null; notSpent: { label: string; amountMinor: number } | null; label: string; onOpen: () => void }) {
  // The device's chart shape: the three bars follow it.
  const shape = useChartShape();
  const radius = barRadius(shape, 99);
  return (
    <button type="button" aria-label={label} onClick={onOpen} data-testid="needs-box" className="ph-focus ph-tap flex w-full items-center gap-[10px] py-[14px] pr-[14px] pl-[16px] text-left">
      <span className="min-w-0 flex-1 space-y-[14px]">
        {rows.map((row) => (
          <span key={row.key} className="block" data-testid={`needs-${row.key}`}>
            <span className="mb-[6px] flex items-baseline justify-between gap-3 text-subheadline leading-[20px]">
              <span className="text-[var(--ph-ink)]">{row.label}</span>
              {/* Past its plan the figure is plain ink, not grey and never a colour (owner, 1 Dec 2026, O1). */}
              <span className={cx('tabular text-right text-footnote leading-[18px]', row.warn ? 'text-[var(--ph-ink)]' : 'text-[var(--ph-ink-3)]')} data-testid={`needs-${row.key}-figure`} data-over={row.warn || undefined}>
                <Money minor={row.usedMinor} currency={currency} />
                {row.plannedMinor !== null && (
                  <>
                    {' of '}
                    {/* A plan below nought (caps above the take-home) with a real minus, never a hyphen. */}
                    <span className="tabular whitespace-nowrap">{signedMoney(row.plannedMinor, (minor) => formatMinor(minor, currency))}</span>
                  </>
                )}
              </span>
            </span>
            {row.plannedMinor !== null && (
              <span aria-hidden className="block w-full overflow-hidden bg-[var(--ph-track)]" style={{ height: barThickness(shape, 6), borderRadius: radius }} data-shape={shape}>
                {row.overShare !== null ? <OverFill share={row.overShare} colour={row.colour} /> : <span className="block h-full" style={{ width: `${row.fill}%`, background: row.colour, borderRadius: radius }} />}
              </span>
            )}
          </span>
        ))}
        {/*
          What is not spent yet (owner, 1 Dec 2026, D1): the take-home less the three, on its own grey line under them, as
          a hair-lined foot inside the box. No bar: it is what is left, not a part with a plan.
        */}
        {notSpent && (
          <span className="flex items-baseline justify-between gap-3 border-t border-[var(--ph-hair)] pt-[10px] text-footnote leading-[18px] text-[var(--ph-ink-3)]" data-testid="needs-not-spent">
            <span>{notSpent.label}</span>
            {/* Below nought, more went out than came in: a real minus, in plain ink, no colour (owner, 1 Dec 2026). */}
            <span className={cx('tabular text-right whitespace-nowrap', notSpent.amountMinor < 0 && 'text-[var(--ph-ink)]')} data-testid="needs-not-spent-figure">
              {signedMoney(notSpent.amountMinor, (minor) => formatMinor(minor, currency))}
            </span>
          </span>
        )}
        {/* What events cost, taken off the take-home before the three share it: why Not spent yet reads lower. */}
        {apart && (
          <span className="block text-footnote leading-[18px] text-[var(--ph-ink-3)]" data-testid="needs-apart">
            {apart.label} <Money minor={apart.amountMinor} currency={currency} /> · kept out
          </span>
        )}
      </span>
      <span aria-hidden className="shrink-0 text-body leading-none text-[var(--ph-chevron)]">
        {'›'}
      </span>
    </button>
  );
}

const monthName = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

/**
 * The Budget page's Essential · Lifestyle · Debts & savings box: what each used this month of what the caps plan for
 * it. Used is the figure Cashflow's Income page 2 shows for the month, read the same way (owner, 28 Nov 2026): events
 * kept out taken off the take-home first, a sinking fund's month as its mark. Planned is the caps under each mark, and
 * Debts & savings the take-home (or the income so far) less both. Debts & savings used is what was put away or paid on
 * debts so far; Not spent yet is a grey line under the three (owner, 1 Dec 2026, D1). A tap opens that Cashflow page.
 */
export function NeedsBox({ sheet, month }: { sheet: BudgetSheetResult; month: string }) {
  // The budget's own month: the workspace's ("Month starts on"), so the box and the caps above it count the same days.
  const range = monthPeriod(month, useMonthStart());
  const split = useEssentialSplit(range, { eventsApart: true });
  const needs = useResolvedNeeds();
  const navigate = useNavigate();
  if (!split.data || !needs.data) return null;
  const rows = needsBoxRows(needsPlan(split.data.split, capsByNeed(sheet.lines, needs.data), sheet.incomePlanMinor));
  const left = notSpentYet(split.data.split, sheet.incomePlanMinor);
  const notSpent = left === null ? null : { label: notSpentName(range), amountMinor: left };
  // Cashflow › Income › "Where … went", on this month, with its ‹ back to Budget.
  const open = () => void navigate({ to: '/transactions', search: { month, page: 'split', from: 'budget' } });
  return (
    <InsetGroup header={SPLIT_TITLE}>
      <Rows rows={rows} currency={split.data.currency} apart={apartRow(split.data.events, split.data.split.apartMinor)} notSpent={notSpent} label={`Where the take-home went, ${monthName(month)}`} onOpen={open} />
    </InsetGroup>
  );
}
