import { categoryPath, currencyInfo, groupedMajorString, sinkingSheetLine, groupTypedAmount, isNotMonthlyRepeat, isoDate, monthName, ordinal, parseGroupedMajor, periodMonthOf, refaceTypedAmount, WEEKS_EVERY_MAX, WEEKS_EVERY_MIN, weeklyStartOn } from '@expanses/core';
import { deleteExpenseTemplate, saveExpenseTemplate } from '@expanses/db';
import { useNavigate, useParams } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { useMonthStart } from '../workspaces/queries';
import { canPayWith } from '../../lib/account-types';
import { moneyHolders, useAccounts, useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { DestructiveRow, InsetGroup, InsetRow, LargeTitle, PickerRow, SCREEN, SelectRow, TextRow } from '../../ui/native';
import { CategoryPicker } from '../transactions/CategoryPicker';
import { CurrencySheet } from '../transactions/CurrencySheet';
import { NOT_MONTHLY_BILL_NOTE } from '../transactions/not-monthly';
import { useExpenseTemplates } from '../transactions/queries';
import { PaidFromSheet, usePaidFromLabels } from './PaidFromSheet';
import { fundPreview } from './bill-view';
import { FundPickerSheet, SinkingFundRow } from '../funds/FundRows';
import { billPageWords, fundAccountHeld, fundAccountName, fundAccountsOf, fundSheetLine, reservedHint, reservedOf } from '../funds/fund-words';
import { selectFigure } from '../../lib/caret';
import { useBudgetFundClaims, useSinkingFunds } from './queries';
import { billEveryChoice, everyChoiceRepeat } from './bill-every';
import { MONTHLY_EVERY_HEADER, YEARLY_EVERY_HEADER } from '../budget/frequency-form';

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
const EVERY = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const WEEKS = Array.from({ length: WEEKS_EVERY_MAX - WEEKS_EVERY_MIN + 1 }, (_, i) => WEEKS_EVERY_MIN + i);

/** Under a bill by weeks: the one rule its dates follow (owner's mockup, 25 Nov 2026). */
export const WEEKLY_BILL_NOTE = 'The next one is counted from the last payment, so paying early or late moves the rest with it.';

export function EditBillRoute() {
  const { billId } = useParams({ from: '/bills/$billId/edit' });
  return <BillFormPage billId={billId} />;
}

/**
 * A bill's own page, for adding one or changing it: what it is, what it costs, and when it is out and due.
 *
 * Its own page rather than inline in a list — the schedule (out day, pay-by day) needs room the list row does not
 * have, and the same form serves an edit by loading the bill it was given.
 */
export function BillFormPage({ billId }: { billId?: string }) {
  const { database, ws } = useApp();
  const monthStart = useMonthStart();
  const navigate = useNavigate();
  const invalidate = useInvalidateAll();
  const accounts = useAccounts();
  const templates = useExpenseTemplates();
  const funds = useSinkingFunds(isoDate());
  // One fund per cost: a budget copied from this bill owns its fund, and this row sets that one.
  const budgetFunds = useBudgetFundClaims(isoDate());

  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [categoryAccountId, setCategoryAccountId] = useState('');
  const [moneyAccountId, setMoneyAccountId] = useState('');
  // '' follows the account that pays: the bill is then written in that account's money, as every bill was before this.
  const [currency, setCurrency] = useState('');
  // Every month, every few weeks from the day chosen below, every few months from the month chosen below, or once a year in it.
  const [repeat, setRepeat] = useState<'monthly' | 'weeks' | 'months' | 'yearly'>('monthly');
  const [month, setMonth] = useState('');
  const [every, setEvery] = useState('3');
  // P4 (owner, 5 Dec 2026): which row of the Every list — "every N months" (m-N, the Monthly budget's) or "N times a year"
  // (t-N, the Yearly budget's); 'months' keeps any other gap, on the Yearly budget as before.
  const [choice, setChoice] = useState<string>('monthly');
  const [weeks, setWeeks] = useState('3');
  // A bill by weeks is first due on this day; after that, N weeks after each payment.
  const [startsOn, setStartsOn] = useState(() => isoDate());
  // A bill every few months or a year can save up each month in an account already held: its Sinking fund, '' for None.
  // Each month is worked out only (owner, 27 Nov 2026). Reserved under it (owner, 4 Dec 2026, 1A): money already in the
  // account for this bill when the fund is set, as the budget sheet had it; more later goes in with ＋ Reserve on its page.
  const [fundAccountId, setFundAccountId] = useState('');
  const [reserved, setReserved] = useState('');
  const [pickingFund, setPickingFund] = useState(false);
  const fundOn = fundAccountId !== '';
  // The day a monthly bill comes out; for a yearly or every-few-months bill the one date it has, which is its due-by day.
  const [outDay, setOutDay] = useState('');
  const [payBy, setPayBy] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [loaded, setLoaded] = useState(false);
  const [pickingCategory, setPickingCategory] = useState(false);
  const [pickingPayer, setPickingPayer] = useState(false);
  const [pickingCurrency, setPickingCurrency] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const chosen = (accounts.data ?? []).find((account) => account.id === categoryAccountId);
  // What a bill is paid with: money kept for spending, or a card — the same answer every "Paid with" gives.
  const wallets = moneyHolders(accounts.data ?? []).filter((account) => canPayWith(account, moneyAccountId));
  const payer = wallets.find((account) => account.id === moneyAccountId);
  const { nameOf: paidName } = usePaidFromLabels(wallets);
  // What the Currency row shows and the amount is read in: the one picked, else the payer's, else the workspace's.
  const payerCurrency = (accounts.data ?? []).find((account) => account.id === moneyAccountId)?.currency ?? ws.baseCurrency;
  const billCurrency = currency || payerCurrency;

  // Money the fund can be set aside in: spendable accounts (savings included) in the bill's money; the saved one is kept.
  const fundAccounts = fundAccountsOf(accounts.data ?? [], billCurrency, fundAccountId || null);
  const parsedAmount = (() => {
    try {
      return amount.trim() ? parseGroupedMajor(amount.trim(), billCurrency) : null;
    } catch {
      return null;
    }
  })();
  // What each month comes to — the bill over the months left — and the month it is paid in: the grey line under the row.
  const worked =
    parsedAmount !== null && parsedAmount > 0 && month !== '' && outDay !== ''
      ? fundPreview({
          targetMinor: parsedAmount,
          today: isoDate(),
          repeat,
          repeatMonth: Number(month),
          every: Number(every),
          dayOfMonth: Number(outDay),
          currency: billCurrency,
          saved: billId ? (templates.data ?? []).find((t) => t.id === billId) : null,
        })
      : null;
  const storedFund = billId ? (funds.data ?? []).find((f) => f.billId === billId) : undefined;
  const savedBill = billId ? (templates.data ?? []).find((t) => t.id === billId) : undefined;
  // A Family bill's fund kept in the partner's own account (0150): named as it was sent, with whose it is.
  const sentName = storedFund && storedFund.accountId === fundAccountId && !storedFund.accountHeld ? storedFund.accountName : null;
  // A fund already running reads as it is while the bill is as saved; anything changed is worked out afresh.
  const budgetFund = billId ? (budgetFunds.data ?? []).find((claim) => claim.billId === billId) : undefined;
  // The bill's own fund (a budget's that still owns it is read as before, until it moves to the bill): Reserved shows.
  const ownFund = fundOn && !(budgetFund && budgetFund.accountId === fundAccountId);
  const reservedMinor = (() => {
    try {
      return reservedOf(reserved, billCurrency);
    } catch {
      return null;
    }
  })();
  // "233.334 a month until March, then 100.000 a month" (mockup frame 1): what Save would set aside, Reserved counted.
  const ownLine =
    worked && parsedAmount !== null && reservedMinor !== null
      ? sinkingSheetLine({
          existing: storedFund ? { monthlyMinor: storedFund.baseMonthlyMinor, startedMonth: storedFund.startedMonth, entries: storedFund.entries } : null,
          existingCustom: storedFund?.custom ?? false,
          targetMinor: parsedAmount,
          oldTargetMinor: savedBill?.amountMinor ?? null,
          today: isoDate(),
          dueMonth: storedFund && savedBill?.amountMinor === parsedAmount && storedFund.dueMonth === worked.dueMonth ? storedFund.dueMonth : worked.dueMonth,
          currency: billCurrency,
          typedMonthlyMinor: null,
          openingMinor: reservedMinor,
          // The month running as the workspace counts months (C3), as Save works the fund out.
          currentMonth: periodMonthOf(isoDate(), monthStart),
          every: repeat === 'months' ? Number(every) : 12,
        })
      : null;
  // Which budget page the bill is on (5A, frame 9): the Monthly one with a fund, the Yearly one with None.
  const fundWords = !fundOn
    ? worked
      ? billPageWords(null, worked.dueMonth, billCurrency)
      : null
    : !ownFund && budgetFund?.line
      ? fundSheetLine(budgetFund.line, budgetFund.currency, budgetFund.startsOn)
      : ownLine && worked
        ? billPageWords(ownLine, ownLine.kind === 'catch-up' ? ownLine.untilMonth : ownLine.dueMonth, billCurrency)
        : null;

  // Filled once the bill being edited has arrived; not kept in sync after, so typing is never clobbered.
  useEffect(() => {
    if (!billId || loaded || !accounts.data || funds.isPending || budgetFunds.isPending) return;
    const bill = (templates.data ?? []).find((t) => t.id === billId);
    if (!bill) return;
    setName(bill.name);
    // Written in the bill's own currency (else the paying account's), the one save parses it back in: a USD bill must not read as rupiah.
    const payer = accounts.data.find((account) => account.id === bill.moneyAccountId);
    setAmount(bill.amountMinor === null ? '' : groupedMajorString(bill.amountMinor, bill.currency ?? payer?.currency ?? ws.baseCurrency));
    setCurrency(bill.currency ?? '');
    setCategoryAccountId(bill.categoryAccountId);
    setMoneyAccountId(bill.moneyAccountId);
    setRepeat(bill.repeat);
    setMonth(bill.repeatMonth === null ? '' : String(bill.repeatMonth));
    setEvery(String(bill.repeat === 'months' ? (bill.repeatEvery ?? 3) : 3));
    setChoice(billEveryChoice(bill));
    if (bill.repeat === 'weeks') {
      setWeeks(String(bill.repeatEvery ?? 3));
      setStartsOn(weeklyStartOn(bill.startsMonth, bill.dayOfMonth));
    }
    // A bill that is not monthly has one date, the day it is due by: an older yearly bill with a later due-by day shows that day.
    setOutDay(String(bill.repeat !== 'monthly' && bill.payByDay !== null && bill.payByDay >= bill.dayOfMonth ? bill.payByDay : bill.dayOfMonth));
    setPayBy(bill.repeat === 'monthly' ? String(bill.payByDay ?? '') : '');
    if (bill.repeat === 'weeks') setOutDay(String(bill.dayOfMonth));
    const fund = (funds.data ?? []).find((f) => f.billId === billId) ?? (budgetFunds.data ?? []).find((claim) => claim.billId === billId);
    if (fund) setFundAccountId(fund.accountId);
    const opening = (funds.data ?? []).find((f) => f.billId === billId)?.entries.find((entry) => entry.kind === 'opening')?.amountMinor ?? 0;
    if (opening > 0) setReserved(groupedMajorString(opening, bill.currency ?? payer?.currency ?? ws.baseCurrency));
    setLoaded(true);
  }, [billId, loaded, templates.data, accounts.data, funds.data, budgetFunds.data, ws.baseCurrency]);

  // Until the bill has loaded there is nothing to type into: a field typed in first would be overwritten by the
  // bill as it lands, and a Save would write the blank form over it. A bill that is no longer there opens blank.
  const waiting = Boolean(billId) && !loaded && !templates.isError && !(templates.isSuccess && !(templates.data ?? []).some((t) => t.id === billId));

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const weekly = repeat === 'weeks';
    if (weekly && !/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) {
      setError(new Error('Choose the day it starts'));
      return;
    }
    if (!weekly && repeat !== 'monthly' && month === '') {
      setError(new Error(repeat === 'yearly' ? 'Choose the month' : 'Choose the starting month'));
      return;
    }
    if (!weekly && outDay === '') {
      setError(new Error(repeat === 'monthly' ? 'Choose the bill date' : 'Choose the due day'));
      return;
    }
    const saving = (repeat === 'yearly' || repeat === 'months') && fundOn;
    if (saving && parsedAmount === null) {
      setError(new Error('A sinking fund needs a fixed amount'));
      return;
    }
    try {
      // Sent only when it differs from what is kept: an untouched Reserved keeps its entry and its day.
      const typedReserved = saving && ownFund ? reservedOf(reserved, billCurrency) : undefined;
      const keptReserved = storedFund?.entries.find((entry) => entry.kind === 'opening')?.amountMinor ?? 0;
      const alreadySavedMinor = typedReserved !== undefined && (typedReserved !== keptReserved || !storedFund) ? typedReserved : undefined;
      await saveExpenseTemplate(database, ws, {
        id: billId,
        name,
        categoryAccountId,
        moneyAccountId,
        amountMinor: amount.trim() === '' ? null : parseGroupedMajor(amount.trim(), billCurrency),
        currency: currency || null,
        repeat,
        repeatMonth: repeat === 'monthly' || weekly ? null : Number(month),
        repeatEvery: repeat === 'months' ? Number(every) : weekly ? Number(weeks) : null,
        // P4: "every N months" is the Monthly budget's; every other repeat clears it.
        repeatSide: repeat === 'months' && choice.startsWith('m-') ? 'monthly' : null,
        // A bill by weeks is kept by its start day; the one date of a yearly or every-few-months bill is both the day
        // it comes out and the day it is due.
        ...(weekly ? { startsOn } : {}),
        dayOfMonth: weekly ? Number(startsOn.slice(8, 10)) : Number(outDay),
        payByDay: repeat !== 'monthly' || payBy === '' ? null : Number(payBy),
        // Worked out only: no figure of its own. Reserved as shown (empty is nothing).
        fund: saving ? { accountId: fundAccountId, monthlyMinor: null, ...(alreadySavedMinor !== undefined ? { alreadySavedMinor } : {}) } : null,
      });
      await invalidate();
      // A new bill has no page yet to land on; an edit came from one, so Save returns to it.
      if (billId) await navigate({ to: '/bills/$billId', params: { billId } });
      else await navigate({ to: '/bills' });
    } catch (e) {
      setError(e);
    }
  }

  async function stop() {
    if (!billId) return;
    // Keeps every payment and skip on record; it just stops asking for the next one.
    if (!window.confirm(`Stop ${name}? Its payments stay in the history.`)) return;
    setError(null);
    try {
      await deleteExpenseTemplate(database, ws, billId);
      await invalidate();
      await navigate({ to: '/bills' });
    } catch (e) {
      setError(e);
    }
  }

  /*
   * Save is the corner button, as it is on every form in the kit — a glyph at every width, the user's choice.
   * Cancel is where it already went: an edit came from the bill's own page, a new bill from the list, and that
   * is exactly what the named back line above the title says. It stays a row of its own as well, because
   * "Cancel" is an action this screen has always offered by that name.
   */
  const backTo = billId ? ('/bills/$billId' as const) : ('/bills' as const);
  const backParams = billId ? { billId } : undefined;

  return (
    <div className={SCREEN}>
      <LargeTitle
        title={billId ? 'Edit bill' : 'New bill'}
        back={billId ? 'Bill' : 'Bills'}
        backTo={backTo}
        backParams={backParams}
        actions={[{ key: 'save', label: 'Save', glyph: <Check size={22} aria-hidden />, run: () => form.current?.requestSubmit() }]}
      />
      {waiting ? (
        <p className="text-subheadline text-[var(--ph-ink-3)]">Loading…</p>
      ) : (
        <form ref={form} onSubmit={save}>
          <ErrorBox error={error ?? templates.error} />
          <InsetGroup>
            <TextRow label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Bill name" />
            <PickerRow label="Currency" value={billCurrency} onOpen={() => setPickingCurrency(true)} />
            <TextRow
              label="Amount"
              prefix={billCurrency}
              value={amount}
              onChange={(e) => setAmount(groupTypedAmount(e.target.value, billCurrency, amount))}
              inputMode="decimal"
              placeholder="Amount"
              info="Leave it empty when it changes every month, like electricity. It will be asked for each time."
            />
            <PickerRow
              label="Category"
              value={chosen ? categoryPath(accounts.data ?? [], chosen.id) : ''}
              placeholder="Choose a category"
              onOpen={() => setPickingCategory(true)}
            />
            <PickerRow
              label="Paid from"
              value={payer ? paidName(payer) : ''}
              placeholder="Choose an account"
              onOpen={() => setPickingPayer(true)}
            />
          </InsetGroup>

          {/* Yearly or every few months (always 2 or more): Cashflow leaves its payments out of a month (`not-monthly.ts`). */}
          <InsetGroup
            footer={
              repeat === 'weeks' ? (
                <span data-testid="weekly-bill-note">{WEEKLY_BILL_NOTE}</span>
              ) : isNotMonthlyRepeat(repeat, repeat === 'months' ? Number(every) : null) ? (
                <span data-testid="not-monthly-bill-note">{NOT_MONTHLY_BILL_NOTE}</span>
              ) : undefined
            }
          >
            <SelectRow
              label="Repeats"
              value={choice}
              onChange={(e) => {
                const picked = everyChoiceRepeat(e.target.value);
                setChoice(e.target.value);
                setRepeat(picked.repeat);
                if (picked.every !== null) setEvery(String(picked.every));
                // Every few months starts from this month unless another is chosen.
                if (picked.repeat === 'months' && month === '') setMonth(String(Number(isoDate().slice(5, 7))));
              }}
            >
              {/* Two headed groups (owner, 5 Dec 2026, P4): what each is paid from decides Monthly or Yearly. */}
              <optgroup label={MONTHLY_EVERY_HEADER}>
                <option value="monthly">Every month</option>
                <option value="weeks">Every few weeks</option>
                <option value="m-2">Every 2 months</option>
                <option value="m-3">Every 3 months</option>
                <option value="m-6">Every 6 months</option>
              </optgroup>
              <optgroup label={YEARLY_EVERY_HEADER}>
                <option value="yearly">Once a year</option>
                <option value="t-2">Twice a year</option>
                <option value="t-3">3 times a year</option>
                <option value="t-4">4 times a year</option>
                <option value="months">Every few months</option>
              </optgroup>
            </SelectRow>
            {choice === 'months' && (
              <SelectRow label="Months" value={every} onChange={(e) => setEvery(e.target.value)}>
                {EVERY.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </SelectRow>
            )}
            {repeat === 'weeks' && (
              <>
                <SelectRow label="Every" id="bill-weeks" value={weeks} onChange={(e) => setWeeks(e.target.value)}>
                  {WEEKS.map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? '1 week' : `${n} weeks`}
                    </option>
                  ))}
                </SelectRow>
                <TextRow label="Starts on" id="bill-starts-on" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
              </>
            )}
            {(repeat === 'yearly' || repeat === 'months') && (
              <SelectRow label={repeat === 'yearly' ? 'Month' : 'Starting'} value={month} onChange={(e) => setMonth(e.target.value)}>
                <option value="">Choose a month</option>
                {MONTHS.map((m) => (
                  <option key={m} value={m}>
                    {monthName(`2026-${String(m).padStart(2, '0')}`, 'long')}
                  </option>
                ))}
              </SelectRow>
            )}
            {repeat === 'weeks' ? null : repeat === 'monthly' ? (
              <>
                <SelectRow label="Bill date" value={outDay} onChange={(e) => setOutDay(e.target.value)}>
                  <option value="">Choose a day</option>
                  {DAYS.map((day) => (
                    <option key={day} value={day}>
                      {ordinal(day)}
                    </option>
                  ))}
                </SelectRow>
                <SelectRow label="Due by" value={payBy} onChange={(e) => setPayBy(e.target.value)}>
                  <option value="">No due day</option>
                  {DAYS.map((day) => (
                    <option key={day} value={day}>
                      {ordinal(day)}
                    </option>
                  ))}
                </SelectRow>
              </>
            ) : (
              <SelectRow label="Due by" value={outDay} onChange={(e) => setOutDay(e.target.value)}>
                <option value="">Choose a day</option>
                {DAYS.map((day) => (
                  <option key={day} value={day}>
                    {ordinal(day)}
                  </option>
                ))}
              </SelectRow>
            )}
          </InsetGroup>

          {/* One row, as on a budget's sheet (owner, 27 Nov 2026, mockup "Sinking funds"): None or an account, and the grey
              line of what each month sets aside. */}
          {(repeat === 'yearly' || repeat === 'months') && (
            <SinkingFundRow
              accountName={fundOn ? fundAccountName(accounts.data ?? [], fundAccountId, sentName) : null}
              line={fundWords}
              onOpen={() => setPickingFund(true)}
              // A partner's own account (Q2 option a): named, never changed from here.
              disabled={!fundAccountHeld(accounts.data ?? [], fundAccountId || null)}
            >
              {ownFund && (
                <TextRow
                  label="Reserved"
                  value={reserved}
                  placeholder="Optional"
                  inputMode={billCurrency === 'IDR' ? 'numeric' : 'decimal'}
                  hint={reservedHint(fundAccountName(accounts.data ?? [], fundAccountId, sentName))}
                  data-testid="fund-already-saved"
                  onFocus={(e) => selectFigure(e.currentTarget)}
                  onChange={(e) => setReserved(groupTypedAmount(e.target.value, billCurrency, reserved))}
                />
              )}
            </SinkingFundRow>
          )}

          <InsetGroup>
            <InsetRow title="Cancel" action to={backTo} params={backParams} />
          </InsetGroup>

          {/* Loses nothing — every payment stays in the history — so it is drawn calm, not in the alarm's red. */}
          {billId && (
            <InsetGroup>
              <DestructiveRow calm label="Stop this bill" onClick={() => void stop()} />
            </InsetGroup>
          )}
        </form>
      )}
      {/* The same searchable tree as Add transaction; a bill is recorded into the open book, which the picker already honours. */}
      {pickingCurrency && (
        <CurrencySheet
          value={billCurrency}
          accountCurrency={payerCurrency}
          baseCurrency={ws.baseCurrency}
          // Picking the paying account's own currency goes back to following it, so a later change of account carries the bill along.
          onPick={(code) => {
            // The typed figure is read in the field's own marks and regrouped for the new currency (US$1.500 is 1.500
            // dinar, not 1,5); a currency without cents drops them.
            setAmount((typed: string) => refaceTypedAmount(typed, code));
            setCurrency(code === payerCurrency ? '' : code);
          }}
          onClose={() => setPickingCurrency(false)}
        />
      )}
      {pickingFund && (
        <FundPickerSheet accounts={fundAccounts} value={fundAccountId || null} what="bill" onPick={(id) => {
            setFundAccountId(id ?? '');
            // None lets the fund's money go, Reserved with it.
            if (!id) setReserved('');
          }} onClose={() => setPickingFund(false)} />
      )}
      {pickingPayer && <PaidFromSheet accounts={wallets} value={moneyAccountId} onPick={setMoneyAccountId} onClose={() => setPickingPayer(false)} />}
      {pickingCategory && (
        <CategoryPicker kind="expense" lockKind title="Category" value={categoryAccountId || undefined} onPick={setCategoryAccountId} onClose={() => setPickingCategory(false)} />
      )}
    </div>
  );
}
