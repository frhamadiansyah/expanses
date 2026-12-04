import { formatMinor } from '@expanses/core';
import type { AccountRow } from '@expanses/db';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { Sheet } from '../../app/Sheet';
import { useBalances } from '../../lib/queries';
import { barRadius, barThickness, useChartShape } from '../../ui/chart-shape';
import { InsetGroup, InsetRow, PickerRow, RowIcon } from '../../ui/native';
import { useSetAsideViews } from '../goals/queries';
import { bareFigure } from '../networth/debt-rows';
import { accountLetters, fundBarParts } from './fund-words';

/*
 * A sinking fund, drawn the same on a budget's sheet, a bill's settings, a bill's page and an account's page (owner,
 * 27 Nov 2026, mockup "Sinking funds").
 */

/** The account's mark: its letters in a small circle, as the mockup's list draws BCA, TT and J. */
export function AccountLetters({ name }: { name: string }) {
  return (
    <RowIcon size={28}>
      <span aria-hidden className="text-smallest leading-none font-semibold tracking-[-0.01em]">
        {accountLetters(name)}
      </span>
    </RowIcon>
  );
}

/**
 * The one form row: "Sinking fund · None or an account ›", and under it the grey line saying what each month marks.
 * `accountName` null is None. `children` sit under it in the same group (a budget's Already saved).
 */
export function SinkingFundRow({
  accountName,
  line,
  onOpen,
  disabled = false,
  children,
}: {
  accountName: string | null;
  line: string | null;
  onOpen: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <InsetGroup footer={line ? <span data-testid="fund-line">{line}</span> : undefined}>
      <PickerRow label="Sinking fund" value={accountName ?? 'None'} onOpen={onOpen} disabled={disabled} testId="sinking-fund-row" />
      {children}
    </InsetGroup>
  );
}

/**
 * The picker: None at the top (✓ when chosen), then "Set aside in" — the accounts that can hold money, each with its mark
 * and what is free in it now. Picking closes it. Inside a sheet it is a step (‹ goes back); on a page, a sheet of its own.
 */
export function FundPickerSheet({
  accounts,
  value,
  what,
  onPick,
  onClose,
  step = false,
  title = 'Sinking fund',
  footer,
  showCurrency = false,
}: {
  accounts: readonly AccountRow[];
  /** The account chosen, or null for None. */
  value: string | null;
  /** What the money is marked for, for the note under the list: "budget", "bill" or "goal". */
  what: 'budget' | 'bill' | 'goal';
  /** The sheet's title: a goal's Monthly asks "Kept in". */
  title?: string;
  /** The note under the list, when another one is wanted. */
  footer?: string;
  /** Each account's free money with its currency: a list of accounts in several currencies. */
  showCurrency?: boolean;
  onPick: (accountId: string | null) => void;
  onClose: () => void;
  step?: boolean;
}) {
  const views = useSetAsideViews().data;
  const balances = useBalances().data;
  const freeOf = (account: AccountRow) => views?.[account.id]?.freeMinor ?? balances?.[account.id] ?? 0;
  const pick = (accountId: string | null) => {
    onPick(accountId);
    onClose();
  };
  const tick = <Check size={18} aria-hidden className="text-[var(--ph-tint)]" />;
  return (
    <Sheet grouped title={title} onClose={onClose} back={step ? { label: 'Back', run: onClose } : undefined}>
      <InsetGroup>
        <InsetRow title="None" plain chevron={false} value={value === null ? tick : undefined} onClick={() => pick(null)} label={value === null ? 'None, chosen' : 'None'} testId="fund-none" />
      </InsetGroup>
      <InsetGroup header="Reserved in" footer={footer ?? `The money stays where it is. Each month part of the account's money is marked for this ${what}.`}>
        {accounts.map((account) => {
          const free = `Free ${showCurrency ? formatMinor(freeOf(account), account.currency ?? 'IDR') : bareFigure(freeOf(account), account.currency ?? 'IDR')}`;
          return (
            <InsetRow
              key={account.id}
              icon={<AccountLetters name={account.name} />}
              title={account.name}
              subtitle={<span className="tabular">{free}</span>}
              chevron={false}
              value={value === account.id ? tick : undefined}
              onClick={() => pick(account.id)}
              label={`${account.name}, ${free}${value === account.id ? ', chosen' : ''}`}
              testId={`fund-account-${account.name}`}
            />
          );
        })}
      </InsetGroup>
    </Sheet>
  );
}

/** A fund's bar: green what is saved and held, red beside it what the account is missing, grey the rest. */
export function FundBar({
  coveredMinor,
  shortMinor,
  targetMinor,
  colour = 'var(--mean-good)',
}: {
  coveredMinor: number;
  shortMinor: number;
  targetMinor: number;
  /** What is held: green for a fund, the goal colour for a goal. */
  colour?: string;
}) {
  const { saved, missing } = fundBarParts(coveredMinor, shortMinor, targetMinor);
  // The device's chart shape: Thin draws the bar thinner with square ends.
  const shape = useChartShape();
  return (
    <span
      aria-hidden
      className="mt-[4px] flex w-full overflow-hidden bg-[var(--ph-track)]"
      style={{ height: barThickness(shape, 4), borderRadius: barRadius(shape, 99) }}
      data-testid="fund-bar"
      data-shape={shape}
    >
      <span className="block h-full" style={{ width: `${saved * 100}%`, background: colour }} data-testid="fund-bar-saved" />
      {missing > 0 && <span className="block h-full" style={{ width: `${missing * 100}%`, background: 'var(--mean-bad)' }} data-testid="fund-bar-missing" />}
    </span>
  );
}

/**
 * A fund's own row: its name (or the account's, on a bill's page), the bar, and the grey "X of Y · paid in Month".
 * Opens where `to` points. A budget's fund that has reserved nothing yet draws no bar (`bar` false): its words say when
 * it starts (option 1, owner 3 Dec 2026).
 */
export function FundProgressRow({
  title,
  words,
  coveredMinor,
  shortMinor,
  targetMinor,
  onClick,
  testId,
  label,
  bar = true,
}: {
  title: string;
  words: string;
  bar?: boolean;
  coveredMinor: number;
  shortMinor: number;
  targetMinor: number;
  onClick?: () => void;
  testId?: string;
  label?: string;
}) {
  return (
    <InsetRow
      title={title}
      plain
      subtitle={
        <span className="block">
          {bar && <FundBar coveredMinor={coveredMinor} shortMinor={shortMinor} targetMinor={targetMinor} />}
          {/* Wraps rather than cuts off (the row's subtitle truncates): the month it is paid in is the line's point. */}
          <span className="tabular mt-[3px] block text-footnote leading-[16px] whitespace-normal text-[var(--ph-ink-3)]" data-testid="fund-words">
            {words}
          </span>
        </span>
      }
      onClick={onClick}
      testId={testId}
      label={label ?? `${title}, ${words}`}
    />
  );
}
