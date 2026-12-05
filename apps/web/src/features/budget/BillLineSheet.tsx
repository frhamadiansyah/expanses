import { groupedMajorString, groupTypedAmount, isoDate, parseGroupedMajor } from '@expanses/core';
import { type ExpenseTemplateRow, saveExpenseTemplate } from '@expanses/db';
import { useState } from 'react';
import { selectFigure } from '../../lib/caret';
import { useApp } from '../../app/context';
import { Sheet, useChanged } from '../../app/Sheet';
import { useAccounts, useInvalidateAll } from '../../lib/queries';
import { ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, ReadOnlyRow, SelectRow, TextRow } from '../../ui/native';
import { useBillTemplates, useSinkingFunds } from '../bills/queries';
import { bareFigure } from '../networth/debt-rows';
import { monthName } from './plan-view';
import type { OwnLine } from './spending-bills';
import { asideLineWords, billLineEdit, type BillLineForm, billLineSaved, EVERY_GROUPS, everyChoiceWord } from './bill-line-form';

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/**
 * A bill's or a set-aside's own line in Spending, tapped (owner, 5 Dec 2026, T4): a sheet shaped like a budget's — ✕ / ✓,
 * grouped rows. Amount, Every and Paid in (or the due day) are the bill's own values: saving changes the bill, one value
 * in both places. Under them, for a bill saving up, where its money goes; then This month's figures, read-only. The
 * fund's account, Reserved and History stay on the bill's page; nothing here links, opens or removes anything.
 */
export function BillLineSheet({ row, month, currency, onClose }: { row: OwnLine; month: string; currency: string; onClose: () => void }) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const today = isoDate();
  const bill = (useBillTemplates().data ?? []).find((each) => each.id === row.billId);
  const fund = (useSinkingFunds(today).data ?? []).find((each) => each.billId === row.billId);
  const accounts = useAccounts().data ?? [];
  if (!bill) {
    return (
      <Sheet grouped title={row.name} onClose={onClose}>
        <MonthGroup row={row} month={month} currency={currency} />
      </Sheet>
    );
  }
  const billCurrency = bill.currency ?? accounts.find((account) => account.id === bill.moneyAccountId)?.currency ?? ws.baseCurrency;
  return <Editor key={bill.id} bill={bill} billCurrency={billCurrency} fund={fund ? { accountId: fund.accountId, accountName: fund.accountName, dueMonth: fund.dueMonth, planSavedMinor: fund.planSavedMinor, closedMinor: fund.closedMinor, targetMinor: fund.targetMinor } : null} row={row} month={month} currency={currency} onClose={onClose} save={async (input) => {
    await saveExpenseTemplate(database, ws, input);
    await invalidate();
  }} />;
}

/** "This month · December": Reserved and Left for a set-aside, Paid and Left for a bill (ruling: "Paid" for a plain bill). */
function MonthGroup({ row, month, currency }: { row: OwnLine; month: string; currency: string }) {
  const bare = (minor: number) => bareFigure(minor, currency);
  return (
    <InsetGroup header={`This month · ${monthName(month)}`}>
      <InsetRow title={row.kind === 'aside' ? 'Reserved' : 'Paid'} value={bare(row.usedMinor)} chevron={false} testId="month-used" />
      <InsetRow title="Left" value={bare(row.leftMinor)} chevron={false} testId="month-left" />
    </InsetGroup>
  );
}

function Editor({
  bill,
  billCurrency,
  fund,
  row,
  month,
  currency,
  onClose,
  save,
}: {
  bill: ExpenseTemplateRow;
  billCurrency: string;
  fund: { accountId: string; accountName: string; dueMonth: string; planSavedMinor: number; closedMinor: number; targetMinor: number } | null;
  row: OwnLine;
  month: string;
  currency: string;
  onClose: () => void;
  save: (input: Parameters<typeof saveExpenseTemplate>[2]) => Promise<void>;
}) {
  const [form, setForm] = useState<BillLineForm>(() => billLineEdit(bill, (minor) => groupedMajorString(minor, billCurrency)));
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useChanged([form]);
  const months = form.every !== 'monthly' && form.every !== 'weeks';

  async function run() {
    if (busy) return;
    setError(null);
    try {
      const amountMinor = form.amount.trim() ? parseGroupedMajor(form.amount.trim(), billCurrency) : null;
      const input = billLineSaved(bill, form, amountMinor, fund?.accountId ?? null);
      // Nothing changed: nothing written (a fund with a typed figure keeps it).
      if (!input) {
        onClose();
        return;
      }
      setBusy(true);
      await save(input);
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Sheet grouped title={row.name} onClose={onClose} dirty={dirty} confirm={{ label: 'Save bill', disabled: busy, run: () => void run() }}>
      <InsetGroup footer={fund && row.kind === 'aside' ? <span data-testid="aside-line">{asideLineWords(fund, (minor) => bareFigure(minor, currency))}</span> : undefined}>
        <TextRow
          label="Amount"
          value={form.amount}
          placeholder="Amount"
          inputMode={billCurrency === 'IDR' ? 'numeric' : 'decimal'}
          onFocus={(e) => selectFigure(e.currentTarget)}
          onChange={(e) => {
            const typed = groupTypedAmount(e.target.value, billCurrency, form.amount);
            setForm((was) => ({ ...was, amount: typed }));
          }}
        />
        {/* Every keeps the bill's kind: a bill saving up stays every few months or a year (its fund goes on), a monthly
            bill stays monthly — anything else is the bill page's. */}
        {months ? (
          <SelectRow label="Every" value={form.every} onChange={(e) => setForm((was) => ({ ...was, every: e.target.value as BillLineForm['every'] }))}>
            {/* Two headed groups (P4): what each is paid from. A gap the list has no row for stays where it sits. */}
            {EVERY_GROUPS.map((group, index) => (
              <optgroup key={group.header} label={group.header}>
                {[...group.choices, ...(index === 1 && form.every === 'months' ? ['months'] : [])].map((choice) => (
                  <option key={choice} value={choice}>
                    {everyChoiceWord(choice, bill.repeatEvery)}
                  </option>
                ))}
              </optgroup>
            ))}
          </SelectRow>
        ) : (
          <ReadOnlyRow label="Every" value={form.every === 'weeks' ? (bill.repeatEvery && bill.repeatEvery > 1 ? `${bill.repeatEvery} weeks` : 'Week') : 'Month'} />
        )}
        {months && (
          <SelectRow label="Paid in" value={String(form.month)} onChange={(e) => setForm((was) => ({ ...was, month: Number(e.target.value) }))}>
            {MONTHS.map((each) => (
              <option key={each} value={each}>
                {monthName(`2000-${String(each).padStart(2, '0')}`)}
              </option>
            ))}
          </SelectRow>
        )}
        {form.every === 'monthly' && (
          <SelectRow label="Due on" value={String(form.day)} onChange={(e) => setForm((was) => ({ ...was, day: Number(e.target.value) }))}>
            {DAYS.map((day) => (
              <option key={day} value={day}>
                {`Day ${day}`}
              </option>
            ))}
          </SelectRow>
        )}
      </InsetGroup>
      <MonthGroup row={row} month={month} currency={currency} />
      <ErrorBox error={error} />
    </Sheet>
  );
}
