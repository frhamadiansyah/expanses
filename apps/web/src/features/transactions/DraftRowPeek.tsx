import { formatMinor, parseLooseAmount } from '@expanses/core';
import type { AccountRow, DraftRow } from '@expanses/db';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { cx } from '../../ui';
import { PEEK_BUTTON, SidePeek } from '../../ui/native/SidePeek';
import { CellCombo } from './CellCombo';
import { needsLine } from './paste-sheets';
import type { RowOptions } from './QuickRowEditor';
import { groupedAmountCell, quickFromDraft, type QuickValues, readQuick } from './quick-row';
import { type AddedPaidTarget, paidAdds } from './TransactionsTable';

const FIELD =
  'h-[30px] w-full min-w-0 rounded-[5px] border border-transparent bg-transparent px-[6px] text-[13px] text-[var(--ph-ink)] placeholder:text-[var(--ph-ink-3)] hover:border-[var(--ph-hair)] focus:border-[var(--mac-accent)] focus:outline-none';

type Field = 'date' | 'description' | 'category' | 'paid' | 'amount';

const LABELS: Record<Field, string> = { date: 'Date', description: 'Note', category: 'Category', paid: 'Payment method', amount: 'Amount' };

/** The peek's fields: what the row still needs first (owner 2026-12-04), then the rest in the table's order. */
export function peekFieldOrder(needs: readonly string[]): Field[] {
  const missing = needs.flatMap((need): Field[] => (need === 'date' ? ['date'] : need === 'amount' ? ['amount'] : need === 'paid with' ? ['paid'] : []));
  return [...missing, ...(['date', 'description', 'category', 'paid', 'amount'] as const).filter((field) => !missing.includes(field))];
}

/**
 * A not-recorded row of the Mac Cashflow table in the side peek (owner 2026-12-04): opened from its row's open icon. What
 * it still needs comes first, marked; each field saves into the row as it is left; Record is there once the row has a
 * date, an amount and a payment method (a blank category records under Uncategorised); Discard lets it go.
 */
export function DraftRowPeek({
  draft,
  top,
  accounts,
  rowOptions,
  today,
  baseCurrency,
  busy,
  onSave,
  onRecord,
  onDiscard,
  onClose,
  addPaid,
}: {
  draft: DraftRow;
  top: number;
  accounts: readonly AccountRow[];
  rowOptions: RowOptions;
  today: string;
  baseCurrency: string;
  busy: boolean;
  /** Keeps what the fields hold, not recorded. */
  onSave: (values: QuickValues) => void;
  onRecord: (values: QuickValues) => void;
  onDiscard: () => void;
  onClose: () => void;
  addPaid?: (kind: 'card' | 'account', typed: string, target: AddedPaidTarget) => void;
}) {
  // The figure grouped as the table prints it ("55.000"), still a field to type in.
  const fromDraft = quickFromDraft(draft, today, accounts);
  const read = groupedAmountCell(fromDraft, accounts.find((account) => account.id === fromDraft.accountId)?.currency ?? baseCurrency);
  const readKey = JSON.stringify(read);
  const [values, setValues] = useState(read);
  const latest = useRef(values);
  // Once a save lands the row is read again: what it holds now is the start.
  useEffect(() => {
    latest.current = JSON.parse(readKey) as QuickValues;
    setValues(latest.current);
  }, [readKey]);
  const change = (patch: Partial<QuickValues>, save = false) => {
    latest.current = { ...latest.current, ...patch };
    setValues(latest.current);
    if (save) onSave(latest.current);
  };
  const leave = () => {
    if (JSON.stringify(latest.current) !== readKey) onSave(latest.current);
  };
  const needs: readonly string[] = readQuick(values, accounts, today, baseCurrency, { categoryLater: true }).needs;
  // The order is set as the peek opens, so a field filled does not jump away from under the pointer.
  const [order] = useState(() => peekFieldOrder(readQuick(read, accounts, today, baseCurrency, { categoryLater: true }).needs));
  const currency = accounts.find((account) => account.id === values.accountId)?.currency ?? baseCurrency;
  const amountMinor = parseLooseAmount(values.amount, currency);
  const missing = (field: Field) => (field === 'date' && needs.includes('date')) || (field === 'amount' && needs.includes('amount')) || (field === 'paid' && needs.includes('paid with'));
  const control = (field: Field): ReactNode => {
    switch (field) {
      case 'date':
        return <input aria-label="Date" autoComplete="off" placeholder="Date" value={values.date} onChange={(event) => change({ date: event.target.value })} onBlur={leave} className={cx(FIELD, 'tabular-nums')} />;
      case 'description':
        return <input aria-label="Note" autoComplete="off" placeholder="Note" value={values.description} onChange={(event) => change({ description: event.target.value })} onBlur={leave} className={FIELD} />;
      case 'amount':
        return <input aria-label="Amount" autoComplete="off" inputMode="decimal" placeholder="Amount" value={values.amount} onChange={(event) => change({ amount: event.target.value })} onBlur={leave} className={cx(FIELD, 'tabular-nums')} />;
      case 'paid':
        return (
          <CellCombo
            label="Payment method"
            dense
            placeholder="Payment method"
            value={rowOptions.shownKey(values.accountId, values.cardId)}
            options={rowOptions.paidFor(rowOptions.shownKey(values.accountId, values.cardId))}
            resolve={rowOptions.resolvePaid}
            disabled={!rowOptions.ready}
            tail={addPaid ? (typed) => paidAdds(typed, (kind) => addPaid(kind, typed, { draftId: draft.id, values: latest.current })) : undefined}
            onChange={(key) => {
              const [accountId = '', cardId = ''] = key.split(':');
              change({ accountId, cardId }, true);
            }}
          />
        );
      case 'category':
        return (
          <CellCombo
            label="Category"
            dense
            placeholder="Uncategorised"
            value={values.categoryId}
            options={rowOptions.categories}
            resolve={rowOptions.resolveCategory}
            disabled={!rowOptions.ready}
            onChange={(categoryId) => change({ categoryId }, true)}
          />
        );
    }
  };
  return (
    <SidePeek
      top={top}
      label="Row not recorded"
      testId="draft-row-peek"
      title={values.description || 'Not recorded'}
      titleTestId="peek-title"
      subtitle={needs.length > 0 ? `Not recorded — needs ${needsLine(needs)}` : 'Not recorded'}
      noun="row"
      onClose={onClose}
    >
      <div className="px-[14px] pb-[10px]">
        <div data-testid="peek-amount" className="text-[22px] font-semibold text-[var(--ph-ink)] tabular-nums">
          {amountMinor === null ? <span className="text-[var(--ph-ink-3)]">No amount yet</span> : formatMinor(amountMinor, currency)}
        </div>
      </div>
      <dl className="border-t border-[var(--ph-hair)]">
        {order.map((field) => (
          <div key={field} data-testid={`peek-field-${field}`} className="flex items-center border-t border-[var(--ph-hair)] px-3 py-[4px] text-[13px] first:border-t-0">
            <dt className={cx('w-[118px] shrink-0', missing(field) ? 'font-semibold text-[#e0352b]' : 'text-[var(--ph-ink-3)]')}>{LABELS[field]}</dt>
            <dd className="min-w-0 flex-1">{control(field)}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2 px-[14px] pt-[14px] pb-3">
        <button
          type="button"
          disabled={busy || needs.length > 0}
          title={needs.length > 0 ? `Needs ${needsLine(needs)}` : 'Record this row'}
          onClick={() => onRecord(latest.current)}
          className="rounded-full bg-[var(--mk-blue)] px-[13px] py-[5px] text-[13px] font-semibold text-white hover:bg-[var(--mk-blue-hover)] disabled:opacity-40"
        >
          Record
        </button>
        <button type="button" disabled={busy} onClick={onDiscard} className={PEEK_BUTTON}>
          Discard
        </button>
      </div>
    </SidePeek>
  );
}
