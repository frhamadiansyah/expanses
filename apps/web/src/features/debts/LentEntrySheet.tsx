import { type DebtDirection, groupedMajorString, groupTypedAmount, isoDate, parseGroupedMajor } from '@expanses/core';
import { editLoanEntry, type LoanEntry } from '@expanses/db';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet, useChanged } from '../../app/Sheet';
import { canPayWith, WALLET_SUBTYPES } from '../../lib/account-types';
import { moneyHolders, useAccounts, useInvalidateAll, useResolveRates } from '../../lib/queries';
import { ratesForSave } from '../../lib/rates';
import { ErrorBox } from '../../ui';
import { InsetGroup, SelectRow, TextRow } from '../../ui/native';
import { CategoryOptions } from '../cards/options';
import { loanMoneyAccounts } from './debts-form';
import { loanFigureLabels } from './lend-borrow-view';

/**
 * The money lent or borrowed, opened from a loan's History to be changed: the amount, the account it moved through,
 * the day and any fee — the rows of New receivable that belong to the money. Saving replaces the entry, so every
 * balance and the fee's spending follow; a loan made smaller than what has already come back is refused in words.
 *
 * It has no delete of its own: without it there is no loan, and removing that is Delete loan behind ⋯.
 */
export function LentEntrySheet({
  entry,
  direction,
  currency,
  onDone,
}: {
  entry: LoanEntry;
  direction: DebtDirection;
  currency: string;
  onDone: () => void;
}) {
  const { database, ws } = useApp();
  const invalidate = useInvalidateAll();
  const resolveRates = useResolveRates();
  const accounts = useAccounts().data ?? [];
  const today = isoDate();
  // The loan is kept in its own currency, so only accounts in that currency can carry it.
  const money = loanMoneyAccounts(
    // Lent out of what is kept for spending; borrowed into anywhere money can be held.
    moneyHolders(accounts).filter((account) => (direction === 'lent' ? canPayWith(account) : WALLET_SUBTYPES.includes(account.subtype)) && account.currency === currency),
    direction,
  );
  const [amount, setAmount] = useState(() => groupedMajorString(entry.amountMinor, currency));
  const [moneyId, setMoneyId] = useState(entry.moneyAccountId);
  const [occurredOn, setOccurredOn] = useState(entry.occurredOn);
  const [fee, setFee] = useState(() => (entry.feeMinor > 0 ? groupedMajorString(entry.feeMinor, currency) : ''));
  const feesCategoryId = accounts.find((account) => account.kind === 'expense' && account.systemKey === 'miscellaneous.fees_charges')?.id ?? '';
  const [feeCategoryId, setFeeCategoryId] = useState(entry.feeCategoryId ?? '');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useChanged([amount, moneyId, occurredOn, fee, feeCategoryId]);
  const labels = loanFigureLabels(direction);
  const hasFee = fee.trim() !== '' && fee.trim() !== '0';

  async function save() {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      let amountMinor: number;
      let feeMinor = 0;
      try {
        amountMinor = parseGroupedMajor(amount, currency);
        feeMinor = hasFee ? parseGroupedMajor(fee, currency) : 0;
      } catch {
        throw new Error('The amount must be a number');
      }
      if (!(amountMinor > 0)) throw new Error(`Enter the ${labels.given.toLowerCase()}`);
      const ratesToBase = await ratesForSave({ database, ws, currency, occurredOn, amountMinor, typed: '', resolveRates, onMissing: () => {} });
      await editLoanEntry(database, ws, entry.transactionId, {
        occurredOn,
        amountMinor,
        moneyAccountId: moneyId,
        feeMinor,
        feeCategoryId: feeMinor > 0 ? feeCategoryId || feesCategoryId : null,
        ratesToBase,
      });
      await invalidate();
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      grouped
      title={direction === 'lent' ? 'Lent' : 'Borrowed'}
      onClose={onDone}
      dirty={dirty}
      confirm={{ label: 'Save', disabled: busy || amount.trim() === '' || !moneyId, run: () => void save() }}
    >
      <InsetGroup>
        <TextRow label={labels.given} prefix={currency} value={amount} inputMode="decimal" onChange={(e) => setAmount(groupTypedAmount(e.target.value, currency, amount))} placeholder="Amount" />
        <SelectRow label={direction === 'lent' ? 'Paid from' : 'Received into'} value={moneyId} onChange={(e) => setMoneyId(e.target.value)}>
          {money.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name}
            </option>
          ))}
        </SelectRow>
        <TextRow label="Date" type="date" value={occurredOn} max={today} onChange={(e) => setOccurredOn(e.target.value)} />
        <TextRow label="Fee" prefix={currency} value={fee} inputMode="decimal" onChange={(e) => setFee(groupTypedAmount(e.target.value, currency, fee))} placeholder="Amount" />
        {hasFee ? (
          <SelectRow label="Fee category" value={feeCategoryId || feesCategoryId} onChange={(e) => setFeeCategoryId(e.target.value)}>
            <CategoryOptions accounts={accounts} kind="expense" parentSuffix="(general)" />
          </SelectRow>
        ) : null}
      </InsetGroup>
      <ErrorBox error={error} />
    </Sheet>
  );
}
