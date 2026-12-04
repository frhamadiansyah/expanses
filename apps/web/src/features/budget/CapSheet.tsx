import {
  budgetFundLine,
  type BudgetLine,
  formatMinor,
  fundStartsOn,
  fundWaiting,
  groupTypedAmount,
  isoDate,
  parseMajor,
  parsePercentBp,
  periodMonthOf,
  roundUpToMajor,
  shareOfMinor,
} from '@expanses/core';
import { type BudgetRow, clearBudgetOverride, removeBudget, saveBudgetAmounts, setBudgetOverride, type SinkingFundView } from '@expanses/db';
import { ReceiptText } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { selectFigure } from '../../lib/caret';
import { KeyboardStrip, type StripSuggestion } from '../../ui/native/KeyboardStrip';
import { useApp } from '../../app/context';
import { Sheet, useChanged } from '../../app/Sheet';
import { useAccounts, useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, ReadOnlyRow, SelectRow, SwitchRow, TextRow } from '../../ui/native';
import { useBillTemplates, useSinkingFunds } from '../bills/queries';
import { FundPickerSheet, SinkingFundRow } from '../funds/FundRows';
import { fundAccountHeld, fundAccountName, fundAccountsOf, fundSheetLine } from '../funds/fund-words';
import { useMonthStart } from '../workspaces/queries';
import { bareFigure } from '../networth/debt-rows';
import {
  AMOUNT_UNITS,
  type AmountUnit,
  amountRepeatOf,
  amountUnitWord,
  everyLine,
  isAmountWeeksUnit,
  isMonthsUnit,
  monthWords,
  startsInChoices,
} from './frequency-form';
import type { SpendHistory } from './budget-view';
import {
  amountInputOf,
  type BillSuggestion,
  billSuggestionsOf,
  type CapForm,
  lineFigures,
  type LineMonth,
  openForm,
  openLine,
  repeatWords,
  openingOf,
  savedOf,
  setFund,
  setOpening,
  setStart,
  shownOpening,
  setStartsIn,
  setUnit,
  switchMode,
  switchMonth,
  takesFund,
  takeBill,
  takeFigure,
  typeFigure,
} from './cap-sheet-state';
import { useBudgetMonth } from './queries';
import { type Dependant, keptWarning, type ShareBase, shareRowLabel } from './share-form';

/** The figures to start from, over the keyboard (owner, 26 Nov 2026): last month, the 3-month average, the month so far. */
function figureChips(history: SpendHistory | null, line: BudgetLine | undefined, currency: string) {
  return [
    { key: 'last', label: 'Last month', minor: roundUpToMajor(history?.lastMinor ?? 0, currency) },
    { key: 'average', label: '3-month average', minor: history?.averageMinor ?? 0 },
    { key: 'spent', label: 'Spent so far', minor: roundUpToMajor(line?.totalMinor ?? 0, currency) },
  ].filter((chip) => chip.minor > 0);
}

/** The small Rp | % switch beside the figure: a two-option radio group, "Amount or share". */
function UnitPill({ currency, mode, onChange }: { currency: string; mode: 'amount' | 'share'; onChange: (mode: 'amount' | 'share') => void }) {
  const options = [
    { key: 'amount' as const, label: currency === 'IDR' ? 'Rp' : currency },
    { key: 'share' as const, label: '%' },
  ];
  return (
    <span role="radiogroup" aria-label="Amount or share" className="ml-[8px] inline-flex shrink-0 rounded-[8px] bg-[var(--ph-fill)] p-[2px]" data-testid="unit-pill">
      {options.map((option) => {
        const on = option.key === mode;
        return (
          <button
            key={option.key}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={option.label}
            // Down, not click: the figure keeps the keyboard while the switch is made.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange(option.key)}
            className={`ph-focus min-h-[28px] min-w-[34px] rounded-[6px] px-[9px] text-footnote leading-[16px] font-semibold ${on ? 'bg-[var(--ph-surface)] text-[var(--ph-ink)] shadow-[0_1px_2px_rgba(0,0,0,0.1)]' : 'text-[var(--ph-ink-3)]'}`}
          >
            {option.label}
          </button>
        );
      })}
    </span>
  );
}

/**
 * One amount's fields: the figure with its Rp | % switch, Every and its start, and anything the sheet adds under them (Just this
 * month). Over the keyboard while the figure has it: the category's bills to copy from (each a full line), then the
 * three figures; on a desktop the same sit under the form.
 */
function AmountFields({
  form,
  setForm,
  base,
  currency,
  month,
  chips,
  bills,
  children,
}: {
  form: CapForm;
  setForm: (next: (was: CapForm) => CapForm) => void;
  base: ShareBase;
  currency: string;
  month: string;
  chips: ReturnType<typeof figureChips>;
  /** The bills to offer, already without those copied into another amount. */
  bills: readonly BillSuggestion[];
  children?: ReactNode;
}) {
  // The figures ride the keyboard only while the Cap field has it.
  const [capFocused, setCapFocused] = useState(false);
  const { thisMonthOnly, mode, amount, frequency } = form;
  // An override is always a month's figure; only the plan is typed in the unit it is thought of in.
  const unit: AmountUnit = thisMonthOnly ? 'monthly' : frequency;
  // A % is always the plan's: this month's own figure is an amount.
  const sharing = mode === 'share' && !thisMonthOnly;
  const shareMinor = (() => {
    try {
      return shareOfMinor(base.minor, parsePercentBp(amount), currency);
    } catch {
      return 0;
    }
  })();
  const repeat = amountRepeatOf(unit);
  const months = !thisMonthOnly && !sharing && isMonthsUnit(unit);
  // A Quarter or a Year kept from before amounts reads its month; every other few months says the months it falls in.
  const spreadMonth = months && form.spread ? (() => {
    try {
      return formatMinor(Math.round(parseMajor(amount, currency) / (repeat.every ?? 1)), currency);
    } catch {
      return null;
    }
  })() : null;
  // Bills are offered for the plan's amounts only: this month's own figure is no bill's.
  const offered = thisMonthOnly ? [] : bills;
  const suggestions: StripSuggestion[] = offered.map((bill) => ({
    key: bill.templateId,
    label: `${bill.name}, ${bareFigure(bill.amountMinor, currency)} ${repeatWords(bill.unit)}`,
    mark: <ReceiptText size={16} strokeWidth={2} aria-hidden />,
    title: bill.name,
    detail: repeatWords(bill.unit),
    figure: bareFigure(bill.amountMinor, currency),
    onPick: () => setForm((was) => takeBill(was, bill, currency)),
  }));

  // Rp | %, beside the figure (owner, 27 Nov 2026, mockup D s3/s4): the plan as an amount or a share. This month's own
  // figure is always an amount, so it has none.
  const pill = <UnitPill currency={currency} mode={mode} onChange={(next) => setForm((was) => switchMode(was, next, base, currency))} />;

  return (
    <>
      <InsetGroup>
        {sharing ? (
          // What the share comes to sits on the row itself, grey after "Share" (owner, 27 Nov 2026: no line under it);
          // cut short rather than wrapped on a narrow phone. The screen reader hears all of it in the field's name.
          <TextRow
            key="share"
            label="Share"
            aria-label={shareRowLabel(amount, shareMinor, base, currency)}
            middle={
              base.minor > 0 && shareMinor > 0 ? (
                <span aria-hidden className="tabular min-w-0 flex-1 truncate text-body leading-[22px] text-[var(--ph-ink-3)] md:text-subheadline md:leading-[20px]" data-testid="share-figure">
                  · {bareFigure(shareMinor, currency)}
                </span>
              ) : undefined
            }
            value={amount}
            placeholder="%"
            inputMode="decimal"
            trailing={pill}
            autoFocus
            onFocus={(e) => selectFigure(e.currentTarget)}
            onChange={(e) => {
              const typed = e.target.value.replace(/[^\d.,]/g, '');
              setForm((was) => typeFigure(was, typed));
            }}
          />
        ) : (
          <TextRow
            key="cap"
            label="Amount"
            value={amount}
            placeholder="Amount"
            trailing={thisMonthOnly ? undefined : pill}
            inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
            autoFocus
            onFocus={(e) => {
              setCapFocused(true);
              selectFigure(e.currentTarget);
            }}
            onBlur={() => setCapFocused(false)}
            onChange={(e) => {
              const typed = groupTypedAmount(e.target.value, currency, amount);
              setForm((was) => typeFigure(was, typed));
            }}
          />
        )}
        {!thisMonthOnly && !sharing && (
          <SelectRow label="Every" value={frequency} onChange={(e) => setForm((was) => setUnit(was, e.target.value as AmountUnit))}>
            {AMOUNT_UNITS.map((key) => (
              <option key={key} value={key}>
                {amountUnitWord(key)}
              </option>
            ))}
          </SelectRow>
        )}
        {/* A week budget still counts on its bill's dates when it has one; the sheet does not say so (owner, 26 Nov 2026). */}
        {!thisMonthOnly && !sharing && isAmountWeeksUnit(unit) && (
          <TextRow label="Starts on" type="date" value={form.startsOn} onChange={(e) => setForm((was) => setStart(was, e.target.value))} />
        )}
        {months && (
          <SelectRow label="Starts in" value={form.spread ? '' : form.startsIn} onChange={(e) => setForm((was) => setStartsIn(was, e.target.value))}>
            {form.spread && <option value="">Spread over the months</option>}
            {startsInChoices(month, form.spread ? null : form.startsIn).map((choice) => (
              <option key={choice} value={choice}>
                {monthWords(choice)}
              </option>
            ))}
          </SelectRow>
        )}
        {spreadMonth !== null && <ReadOnlyRow label="Per month" value={spreadMonth} />}
        {children}
      </InsetGroup>
      {/* No line under the group (owner, 27 Nov 2026): Every and Starts in already say when it is due, and a copied
          bill is kept in the data only. */}

      {capFocused && !sharing && (
        <KeyboardStrip
          label="Figures to use"
          suggestions={suggestions}
          cells={chips.map((chip) => ({
            key: chip.key,
            label: `${chip.label}, ${bareFigure(chip.minor, currency)}`,
            caption: chip.label,
            title: bareFigure(chip.minor, currency),
            onPick: () => setForm((was) => takeFigure(was, chip.minor, currency)),
          }))}
        />
      )}

      {/* On a desktop, with no keyboard to ride, the same bills and figures sit under the form. */}
      {(chips.length > 0 || suggestions.length > 0) && (
        <section className="mb-[18px] hidden w-full md:block" data-testid="cap-chips">
          <p className="mb-[6px] px-[16px] text-footnote leading-[18px] text-[var(--ph-ink-3)] uppercase">Use a figure</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={item.onPick}
                aria-label={item.label}
                className="ph-focus ph-tap flex min-h-[44px] items-center gap-[8px] rounded-[12px] bg-[var(--ph-surface)] px-[14px] py-[4px] text-left ring-1 ring-[var(--ph-hair)] ring-inset"
              >
                <span className="text-[var(--ph-ink-3)]">{item.mark}</span>
                <span className="flex flex-col">
                  <span className="text-footnote leading-[16px] text-[var(--ph-ink-3)]">
                    {item.title} · {item.detail}
                  </span>
                  <span className="tabular text-subheadline leading-[20px] font-semibold text-[var(--ph-tint)]">{item.figure}</span>
                </span>
              </button>
            ))}
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => setForm((was) => takeFigure(was, chip.minor, currency))}
                aria-label={`${chip.label}, ${bareFigure(chip.minor, currency)}`}
                className="ph-focus ph-tap flex min-h-[44px] flex-col items-start justify-center rounded-[12px] bg-[var(--ph-surface)] px-[14px] py-[4px] text-left ring-1 ring-[var(--ph-hair)] ring-inset"
              >
                <span className="text-footnote leading-[16px] text-[var(--ph-ink-3)]">{chip.label}</span>
                <span className="tabular text-subheadline leading-[20px] font-semibold text-[var(--ph-tint)]">{bareFigure(chip.minor, currency)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

/**
 * The fund an amount saves with: what was picked on the sheet, else its own, else — one fund per cost — the fund of the
 * bill it was copied from, which the budget takes over (from what it saved) once the sheet is saved.
 */
function fundOfForm(form: CapForm, billFund: SinkingFundView | null): string | null {
  if (form.fundPicked || form.fundAccountId) return form.fundAccountId;
  return billFund?.accountId ?? null;
}

/**
 * The amount's Sinking fund row (owner, 27 Nov 2026, mockup "Sinking funds"), under its fields: "None" or an account, ›,
 * and the grey line of what each month marks. Only for an amount every few months. An amount copied from a bill that
 * already saves up shows that bill's fund: one fund per cost, the budget's from the save on.
 *
 * Under it, once an account is chosen, Already saved (owner, 3 Dec 2026, mockup "Sinking fund flow"): money already in
 * the account for it, reserved from today and never counted in a month's budget; the grey line works the months from
 * it. Until its first mark a fund holding nothing says when it starts (option 1): "Starts 25 Dec · …".
 */
function FundSection({
  form,
  setForm,
  row,
  currency,
  billFund,
  accountName,
  accountHeld,
  onOpen,
}: {
  form: CapForm;
  setForm: (next: (was: CapForm) => CapForm) => void;
  row: BudgetRow | undefined;
  currency: string;
  /** The bill the amount was copied from, when that bill still has a fund of its own. */
  billFund: SinkingFundView | null;
  accountName: (id: string) => string;
  /** False for an account this phone does not hold: the row then only reads. */
  accountHeld: (id: string | null) => boolean;
  onOpen: () => void;
}) {
  const monthStart = useMonthStart();
  if (!takesFund(form)) return null;
  const accountId = fundOfForm(form, billFund);
  const thisMonth = periodMonthOf(isoDate(), monthStart);
  const stored = form.id ? row?.amounts.find((amount) => amount.id === form.id) : undefined;
  // Taken over from the bill, until answered: what the bill's fund saved.
  const opening = shownOpening(form, billFund && !stored?.fund ? billFund.savedMinor : null, currency);
  const line = (() => {
    if (!accountId) return null;
    let minor: number;
    let openingMinor: number;
    try {
      minor = parseMajor(form.amount, currency);
      openingMinor = openingOf({ fundOpening: opening }, currency);
    } catch {
      return null;
    }
    const every = amountRepeatOf(form.frequency).every ?? 12;
    const startedMonth = stored?.fund?.startedMonth ?? thisMonth;
    // As stored and saved: the fund as Budget reads it, past payments and all. Changed on the sheet: worked out afresh.
    if (
      stored?.fund &&
      stored.fundRead?.line &&
      stored.amountMinor === minor &&
      stored.startsIn === form.startsIn &&
      stored.every === every &&
      stored.fund.openingMinor === openingMinor
    ) {
      return fundSheetLine(stored.fundRead.line, currency, stored.fundRead.waiting ? fundStartsOn(startedMonth, monthStart) : null);
    }
    const facts = { amountMinor: minor, every, startsIn: form.startsIn, startedMonth, openingMinor, currency, pinned: stored?.fundPins };
    const waiting = fundWaiting(facts, thisMonth);
    return fundSheetLine(budgetFundLine({ ...facts, pinned: undefined }, thisMonth, () => 0), currency, waiting ? fundStartsOn(startedMonth, monthStart) : null);
  })();
  const held = accountHeld(accountId);
  return (
    <SinkingFundRow accountName={accountId ? accountName(accountId) : null} line={line} onOpen={onOpen} disabled={!held}>
      {accountId && (
        <TextRow
          label="Reserved"
          value={opening}
          placeholder="Optional"
          inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
          disabled={!held}
          hint={`In ${accountName(accountId)} now · not counted in a budget.`}
          data-testid="fund-already-saved"
          onFocus={(e) => selectFigure(e.currentTarget)}
          onChange={(e) => {
            const typed = groupTypedAmount(e.target.value, currency, opening);
            setForm((was) => setOpening(was, typed));
          }}
        />
      )}
    </SinkingFundRow>
  );
}

/** The line being edited inside a budget of several amounts: its place in the list (the list's length for a new one). */
type Editing = { index: number; draft: CapForm; fromOne: boolean } | null;

/**
 * The budget of one category: ✕ · its name · ✓. Budget amounts (owner, 27 Nov 2026, mockup D): a budget is a list of
 * amounts, each with its own Every. One amount is the sheet it always was — the figure with its Rp | % switch, Every,
 * Just this month — with an Add an amount button under it. Several are a list, each one line "Every … · amount ›"
 * opening its own fields, then the Add an amount button, Just this month (one switch for the whole budget: this month's own total), and
 * This month with its average month under it.
 *
 * Always opened for a known category, from its row. The Cap row has focus with its figure selected, so typing replaces
 * it; over the keyboard ride the category's recurring bills, a tap copying one's amount and repeat, then the figures
 * to start from (last month, the average, the month so far), a tap each.
 */
export function CapSheet({
  categoryId,
  name,
  history,
  base,
  dependants,
  month,
  currency,
  ready,
  lineOf,
  rowOf,
  onClose,
  yearly,
}: {
  /**
   * Opened from the Yearly budget (owner, 3 Dec 2026): only bills every few months or a year are offered to copy, and with
   * `add` a new amount opens a year in the month on screen — or the bill's amount, repeat and month when one was picked —
   * beside any amounts the budget has.
   */
  yearly?: { add: boolean; bill: BillSuggestion | null };
  categoryId: string;
  /** The category's name, for the sheet's title. */
  name: string;
  /** What it spent in the months before; null while those are still being read. */
  history: SpendHistory | null;
  /** What a % typed here is of: the parent's budget, or this month's take-home. */
  base: ShareBase;
  /** Children that are a % of this budget: removing it keeps each at its figure, as an amount. */
  dependants: readonly Dependant[];
  month: string;
  /** The open workspace's own currency, which a cap is typed and parsed in. */
  currency: string;
  /** False until the workspace's currency is known: nothing is parsed in a guess. */
  ready: boolean;
  lineOf: (id: string) => BudgetLine | undefined;
  rowOf: (id: string) => BudgetRow | undefined;
  onClose: () => void;
}) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const row = rowOf(categoryId);
  const line = lineOf(categoryId);
  const today = isoDate();
  // A yearly amount added from the Yearly budget: a year from the month on screen, or the bill picked, copied.
  const yearlyDraft = (): CapForm => {
    const empty = openLine(undefined, currency, month, today);
    return yearly?.bill ? takeBill(empty, yearly.bill, currency) : { ...empty, frequency: 'yearly' };
  };
  const addingYearly = Boolean(yearly?.add);
  // Several amounts open on their list; one (or none) on the sheet it always was. Adding a yearly amount to a budget that
  // has amounts opens the list with the new one being typed.
  const [lines, setLines] = useState<CapForm[]>(() => {
    if (addingYearly && !row) return [yearlyDraft()];
    return row && (row.amounts.length > 1 || addingYearly) ? row.amounts.map((amount) => openLine(amount, currency, month, today)) : [openForm(row, currency, today, month)];
  });
  const [list, setList] = useState(() => Boolean(row && (row.amounts.length > 1 || addingYearly)));
  const [editing, setEditing] = useState<Editing>(() => (addingYearly && row ? { index: row.amounts.length, draft: yearlyDraft(), fromOne: false } : null));
  // The list's Just this month: one switch for the whole budget, and this month's own total while it is on.
  const [monthOnly, setMonthOnly] = useState(Boolean(row?.overridden));
  const [monthFigure, setMonthFigure] = useState(row?.overridden ? bareFigure(row.amountMinor, currency) : '');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // The Sinking fund list, open over the sheet: for the sheet of one amount, or the amount being edited.
  const [pickingFund, setPickingFund] = useState(false);
  const dirty = useChanged([lines, list, monthOnly, monthFigure]);

  const calendar = useBudgetMonth(month).data ?? null;
  const at: LineMonth = { month, calendar, categoryId };
  const accounts = useAccounts().data ?? [];
  const allBills = useBillTemplates().data ?? [];
  const currencyOf = (id: string) => accounts.find((account) => account.id === id)?.currency ?? null;
  const billFunds = useSinkingFunds(today).data ?? [];
  const billFundOf = (form: CapForm) => (form.copiedFrom ? (billFunds.find((fund) => fund.billId === form.copiedFrom) ?? null) : null);
  // A fund kept in an account this phone does not hold (a partner's own, in a shared workspace) is named as such, and
  // stays where it is: which account is theirs to say (Q2 option a).
  const accountName = (id: string) => fundAccountName(accounts, id);
  const accountHeld = (id: string | null) => fundAccountHeld(accounts, id);
  const chips = figureChips(history, line, currency);
  const monthName = new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long' });
  const monthLong = new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  /** The bills to offer while `form` is typed: none already copied into another amount of the budget, nor into it. */
  const billsFor = (form: CapForm, others: readonly CapForm[]) =>
    billSuggestionsOf(allBills, categoryId, currency, currencyOf, new Set([...others, form].map((other) => other.copiedFrom).filter((id): id is string => id !== null)), month).filter(
      (bill) => !yearly || isMonthsUnit(bill.unit),
    );

  async function run(write: () => Promise<void>) {
    setError(null);
    if (!ready || busy) return;
    try {
      setBusy(true);
      await write();
      await invalidate();
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  /** The sheet of one amount saves as it always did: this month's own figure, or the plan of its one amount. */
  /**
   * The fund each amount saves with: an amount copied from a bill that saves up takes that bill's fund over, with what it
   * saved as Already saved until another figure is typed.
   */
  const ownFund = (form: CapForm): CapForm => {
    const billFund = billFundOf(form);
    const stored = form.id ? row?.amounts.find((amount) => amount.id === form.id) : undefined;
    return { ...form, fundAccountId: fundOfForm(form, billFund), fundOpening: shownOpening(form, billFund && !stored?.fund ? billFund.savedMinor : null, currency) };
  };

  const saveOne = () =>
    run(async () => {
      const saving = savedOf(ownFund(lines[0]!), base, currency);
      if (saving.kind === 'month') await setBudgetOverride(database, ws, { categoryAccountId: categoryId, month, amountMinor: saving.amountMinor });
      else await saveBudgetAmounts(database, ws, { categoryAccountId: categoryId, amounts: [saving.amount] });
    });

  /** The list saves every amount (from this month on, Way 2), then this month's own total or none. */
  const saveList = () =>
    run(async () => {
      const amounts = lines.map((form) => amountInputOf(ownFund(form), base, currency));
      if (monthOnly && !monthFigure.trim()) throw new Error("This month's figure is empty — type a figure");
      const own = monthOnly ? parseMajor(monthFigure, currency) : null;
      await saveBudgetAmounts(database, ws, { categoryAccountId: categoryId, amounts });
      if (own !== null) await setBudgetOverride(database, ws, { categoryAccountId: categoryId, month, amountMinor: own });
      else if (row?.overridden) await clearBudgetOverride(database, ws, categoryId, month);
    });

  async function remove() {
    if (busy) return;
    const thisMonthOnly = list ? monthOnly : lines[0]!.thisMonthOnly;
    // A child that is a % of this budget has nothing to be a share of once it goes: it keeps its figure, as an amount.
    if (dependants.length > 0 && !(thisMonthOnly && row?.overridden && !list)) {
      if (!window.confirm(keptWarning(dependants, currency))) return;
    }
    await run(async () => {
      // With Just this month on, the sheet of one amount takes away only this month's own figure, and the plan stands.
      if (!list && thisMonthOnly && row?.overridden) await clearBudgetOverride(database, ws, categoryId, month);
      else await removeBudget(database, ws, categoryId, month);
    });
  }

  /** Add an amount from the sheet of one: that amount becomes the list's first, and a new one opens. */
  function addFromOne() {
    const first = lines[0]!;
    if (first.thisMonthOnly) {
      setMonthOnly(true);
      setMonthFigure(first.amount);
    } else {
      setMonthOnly(false);
    }
    const plan = first.thisMonthOnly ? switchMonth(first, false, row, base, currency) : first;
    setLines([{ ...plan, thisMonthOnly: false }]);
    setList(true);
    setEditing({ index: 1, draft: openLine(undefined, currency, month, today), fromOne: true });
  }

  /** Back to the list from one amount's fields: kept, or left as it was. */
  function leaveLine(keep: boolean) {
    if (!editing) return;
    if (keep) {
      try {
        amountInputOf(editing.draft, base, currency);
      } catch (e) {
        setError(e);
        return;
      }
      const next = [...lines];
      next[editing.index] = editing.draft;
      setLines(next);
    } else if (editing.fromOne && lines.length === 1) {
      // Back on the sheet of one amount, as it was before Add an amount.
      setList(false);
      setLines([monthOnly ? switchMonth(lines[0]!, true, row, base, currency) : lines[0]!]);
    }
    setError(null);
    setEditing(null);
  }

  function removeLine() {
    if (!editing) return;
    setLines(lines.filter((_, i) => i !== editing.index));
    setEditing(null);
  }

  // The Sinking fund list, a step inside the sheet: for the amount being edited, else the sheet's one amount.
  if (pickingFund) {
    const form = editing ? editing.draft : lines[0]!;
    const value = fundOfForm(form, billFundOf(form));
    const pick = (accountId: string | null) => {
      if (editing) setEditing((was) => (was ? { ...was, draft: setFund(was.draft, accountId) } : was));
      else setLines((was) => [setFund(was[0]!, accountId), ...was.slice(1)]);
    };
    return (
      <FundPickerSheet
        step
        accounts={fundAccountsOf(accounts, currency, value)}
        value={value}
        what="budget"
        onPick={pick}
        onClose={() => setPickingFund(false)}
      />
    );
  }

  // One amount's fields, inside a budget of several.
  if (editing) {
    const others = lines.filter((_, i) => i !== editing.index);
    const stored = editing.index < lines.length;
    return (
      <Sheet
        grouped
        title={name}
        onClose={() => leaveLine(false)}
        back={{ label: 'Back to the amounts', run: () => leaveLine(false) }}
        confirm={{ label: 'Keep this amount', disabled: !ready, run: () => leaveLine(true) }}
      >
        <p className="mb-[6px] px-[16px] text-footnote leading-[18px] text-[var(--ph-ink-3)] uppercase">Amount</p>
        <AmountFields
          form={editing.draft}
          setForm={(next) => setEditing((was) => (was ? { ...was, draft: next(was.draft) } : was))}
          base={base}
          currency={currency}
          month={month}
          chips={chips}
          bills={billsFor(editing.draft, others)}
        />
        <FundSection
          form={editing.draft}
          setForm={(next) => setEditing((was) => (was ? { ...was, draft: next(was.draft) } : was))}
          row={row}
          currency={currency}
          billFund={billFundOf(editing.draft)}
          accountName={accountName}
          accountHeld={accountHeld}
          onOpen={() => setPickingFund(true)}
        />
        <ErrorBox error={error} />
        {stored && lines.length > 1 && (
          <InsetGroup>
            <InsetRow title="Remove this amount" destructive action onClick={removeLine} label="Remove this amount" />
          </InsetGroup>
        )}
      </Sheet>
    );
  }

  // Several amounts: the list, Just this month, and This month with its average.
  if (list) {
    // An amount with a sinking fund, as stored, reads as Budget reads it: the month's mark, and its Plan figure.
    const figures = lines.map((form) => {
      const stored = form.id ? row?.amounts.find((amount) => amount.id === form.id) : undefined;
      if (stored?.fundRead && form.fundAccountId === stored.fund?.accountId && !form.touched) return { monthMinor: stored.monthMinor, averageMinor: stored.fundRead.planMinor };
      return lineFigures(form, base, currency, at);
    });
    const planMonth = figures.reduce((sum, figure) => sum + figure.monthMinor, 0);
    const average = figures.reduce((sum, figure) => sum + figure.averageMinor, 0);
    const shown = (() => {
      if (!monthOnly) return planMonth;
      try {
        return parseMajor(monthFigure, currency);
      } catch {
        return planMonth;
      }
    })();
    const shareOf = base.basis === 'parent' ? `of ${base.label}` : 'of take-home';
    return (
      <Sheet grouped title={name} onClose={onClose} dirty={dirty} confirm={{ label: 'Save budget', disabled: !ready || busy, run: () => void saveList() }}>
        <InsetGroup header="Amounts">
          {lines.map((form, index) => {
            const input = (() => {
              try {
                return amountInputOf(form, base, currency);
              } catch {
                return null;
              }
            })();
            const figure = form.mode === 'share' ? `${form.amount}%` : form.amount;
            const every = input ? everyLine({ frequency: input.frequency, every: input.every ?? null, startsIn: input.startsIn ?? null, share: input.share ?? null }, shareOf) : '';
            // One line (owner, 27 Nov 2026): the repeat at the left, the figure at the right, then ›.
            return (
              <InsetRow
                key={`${form.id ?? 'new'}-${index}`}
                testId={`amount-line-${index}`}
                title={every}
                plain
                value={figure}
                valueTone="ink"
                onClick={() => setEditing({ index, draft: form, fromOne: false })}
                label={`${figure}, ${every}`}
              />
            );
          })}
        </InsetGroup>
        <InsetGroup>
          <InsetRow
            title="Add an amount"
            action
            testId="add-amount"
            onClick={() => setEditing({ index: lines.length, draft: openLine(undefined, currency, month, today), fromOne: false })}
            label="Add an amount"
          />
        </InsetGroup>

        <InsetGroup>
          <SwitchRow
            label="Just this month"
            checked={monthOnly}
            onChange={(on) => {
              setMonthOnly(on);
              if (on && !monthFigure.trim()) setMonthFigure(bareFigure(planMonth, currency));
            }}
          />
          {monthOnly && (
            <TextRow
              label={monthName}
              value={monthFigure}
              placeholder="Amount"
              inputMode={currency === 'IDR' ? 'numeric' : 'decimal'}
              onFocus={(e) => selectFigure(e.currentTarget)}
              onChange={(e) => setMonthFigure(groupTypedAmount(e.target.value, currency, monthFigure))}
            />
          )}
        </InsetGroup>

        <InsetGroup>
          <InsetRow
            testId="this-month-total"
            title={<span className="font-semibold">This month</span>}
            subtitle={monthLong}
            chevron={false}
            value={
              <span className="block text-right">
                <span className="tabular block font-semibold text-[var(--ph-ink)]" data-testid="this-month-figure">
                  {bareFigure(shown, currency)}
                </span>
                <span className="block text-footnote leading-[16px] text-[var(--ph-ink-3)]" data-testid="average-figure">
                  On average {bareFigure(average, currency)} a month
                </span>
              </span>
            }
          />
        </InsetGroup>

        <ErrorBox error={error} />
        {row && (
          <InsetGroup>
            <InsetRow title="Remove budget" action onClick={() => void remove()} label="Remove budget" />
          </InsetGroup>
        )}
      </Sheet>
    );
  }

  // One amount (or a budget not set yet): the sheet it always was, with an Add an amount button under it.
  const form = lines[0]!;
  return (
    <Sheet grouped title={name} onClose={onClose} dirty={dirty} confirm={{ label: 'Save budget', disabled: !ready || busy, run: () => void saveOne() }}>
      <AmountFields
        form={form}
        setForm={(next) => setLines((was) => [next(was[0]!)])}
        base={base}
        currency={currency}
        month={month}
        chips={chips}
        bills={billsFor(form, [])}
      >
        {/* Only a cap that exists can be changed for one month: there is nothing to override before it. */}
        {row && <SwitchRow label="Just this month" checked={form.thisMonthOnly} onChange={(on) => setLines((was) => [switchMonth(was[0]!, on, row, base, currency)])} />}
      </AmountFields>
      {/* One row under the amount (owner, 27 Nov 2026, mockup "Sinking funds"): only for an amount every few months. */}
      <FundSection
        form={form}
        setForm={(next) => setLines((was) => [next(was[0]!), ...was.slice(1)])}
        row={row}
        currency={currency}
        billFund={billFundOf(form)}
        accountName={accountName}
        accountHeld={accountHeld}
        onOpen={() => setPickingFund(true)}
      />
      {/* A button like Remove budget (owner, 27 Nov 2026), not a line of tint text. */}
      {!form.thisMonthOnly && (
        <InsetGroup>
          <InsetRow title="Add an amount" action testId="add-amount" onClick={addFromOne} label="Add an amount" />
        </InsetGroup>
      )}

      <ErrorBox error={error} />

      {row && (
        <InsetGroup>
          <InsetRow title="Remove budget" action onClick={() => void remove()} label="Remove budget" />
        </InsetGroup>
      )}
    </Sheet>
  );
}

