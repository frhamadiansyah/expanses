import { formatMinor } from '@expanses/core';
import { useEffect, useState } from 'react';
import { cx } from '../../ui';
import type { ComboOption } from './CellCombo';
import { addLabel, checkTitle, type CheckRow, rowsToAdd, withCategory, withPaid } from './paste-check';
import type { PastedRow } from './paste-categories';
import { shortDate } from './quick-row';

/*
 * The paste check sheet (E1, owner 2026-12-02): the rows a paste read, before they land — Date, Note, Amount, Payment
 * method and the Category guessed, ⚠ and the reason under a row that cannot be read whole. A row's Category or Payment
 * method can be picked here, a row unticked; Add N rows lands the ticked ones as waiting rows, Cancel lands none.
 */

const SELECT = 'h-[26px] w-full min-w-0 truncate rounded-[6px] bg-[var(--mk-pill)] px-[6px] text-[12.5px] text-[var(--mk-ink)] outline-none focus:outline-2 focus:outline-[var(--mk-blue)]';

export function PasteCheckSheet({
  rows: first,
  today,
  categories,
  paidChoices,
  shownKey,
  currencyOf,
  onAdd,
  onCancel,
}: {
  rows: readonly CheckRow[];
  today: string;
  categories: readonly ComboOption[];
  paidChoices: readonly ComboOption[];
  /** The key a payment method's choice is listed by (`RowOptions.shownKey`). */
  shownKey: (accountId: string, cardId: string) => string;
  currencyOf: (accountId: string) => string;
  onAdd: (rows: PastedRow[]) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<CheckRow[]>(() => [...first]);
  const ticked = rows.filter((row) => row.ticked).length;
  const set = (i: number, next: CheckRow) => setRows((was) => was.map((row, at) => (at === i ? next : row)));
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [onCancel]);
  const warned = rows.filter((row) => row.problems.length > 0).length;
  return (
    // A click beside the sheet does nothing: the picks made in it would be lost. Only Cancel or Esc leaves it.
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/25 p-[24px]">
      <div role="dialog" aria-modal="true" aria-label="Check pasted rows" className="flex max-h-[min(640px,calc(100vh-48px))] w-[min(860px,100%)] flex-col rounded-[14px] bg-[var(--mk-panel)] text-[13px] text-[var(--mk-ink)] shadow-[0_20px_60px_rgb(0_0_0/0.3),0_0_0_0.5px_rgb(0_0_0/0.12)]">
        <div className="flex items-baseline gap-[8px] px-[18px] pt-[16px] pb-[10px]">
          <h2 className="text-[15px] font-bold">{checkTitle(rows.length)}</h2>
          <span className="text-[12.5px] text-[var(--mk-ink-2)]">from a paste{warned > 0 ? ` · ${warned} to check` : ''}</span>
        </div>
        <div className="grid grid-cols-[28px_84px_minmax(0,1.4fr)_112px_minmax(0,1.1fr)_minmax(0,1.2fr)] items-center gap-x-[8px] border-b border-[var(--mk-line)] px-[18px] pb-[6px] text-[12px] font-semibold text-[var(--mk-ink-2)]">
          <span />
          <span>Date</span>
          <span>Note</span>
          <span className="text-right">Amount</span>
          <span>Payment method</span>
          <span>
            Category <i className="font-normal not-italic text-[var(--mk-ink-3)]">guessed</i>
          </span>
        </div>
        <ul aria-label="Pasted rows" className="min-h-0 flex-1 overflow-y-auto px-[18px]">
          {rows.map((row, i) => {
            const guessed = !!row.mark.guessed && row.mark.guessed.categoryId === row.values.categoryId;
            const paidKey = row.values.accountId ? shownKey(row.values.accountId, row.values.cardId) : '';
            const paidKnown = paidChoices.some((choice) => choice.value === paidKey);
            return (
              <li key={i} data-testid="check-row" data-warn={row.problems.length > 0 || undefined} className={cx('border-b border-[var(--mk-line)] py-[6px]', !row.ticked && 'opacity-50')}>
                <div className="grid grid-cols-[28px_84px_minmax(0,1.4fr)_112px_minmax(0,1.1fr)_minmax(0,1.2fr)] items-center gap-x-[8px]">
                  <input type="checkbox" aria-label={`Add ${row.values.description || 'this row'}`} checked={row.ticked} onChange={(event) => set(i, { ...row, ticked: event.target.checked })} />
                  <span className={cx('truncate tabular-nums', row.date ? 'text-[var(--mk-ink-2)]' : 'text-[var(--mk-ink-3)]')}>{row.date ? shortDate(row.date, today) : row.cells.date || '—'}</span>
                  <span className="truncate">{row.values.description || <span className="text-[var(--mk-ink-3)]">No note</span>}</span>
                  <span className={cx('truncate text-right tabular-nums', row.amountMinor === null && 'text-[var(--mk-ink-3)]')}>{row.amountMinor !== null ? formatMinor(row.amountMinor, row.currency) : '—'}</span>
                  <select aria-label="Payment method" value={paidKnown ? paidKey : ''} onChange={(event) => set(i, withPaid(row, event.target.value, today, currencyOf))} className={SELECT}>
                    <option value="">{row.cells.paid ? `${row.cells.paid} (new)` : 'Choose…'}</option>
                    {paidChoices.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.meta ? `${choice.label} ···· ${choice.meta}` : choice.label}
                      </option>
                    ))}
                  </select>
                  <span className="flex min-w-0 items-center gap-[6px]">
                    <select aria-label="Category" value={row.values.categoryId} onChange={(event) => set(i, withCategory(row, event.target.value))} className={cx(SELECT, guessed && 'italic')}>
                      <option value="">{row.cells.category ? `${row.cells.category} (not found)` : 'Uncategorised'}</option>
                      {categories.map((choice) => (
                        <option key={choice.value} value={choice.value}>
                          {choice.detail ? `${choice.detail} › ${choice.label}` : choice.label}
                        </option>
                      ))}
                    </select>
                  </span>
                </div>
                {row.problems.length > 0 && (
                  <p data-testid="check-warning" className="mt-[3px] pl-[36px] text-[12px] text-[var(--mk-t-orange)]">
                    ⚠ {row.problems.join(' · ')}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-between gap-[10px] px-[18px] py-[12px]">
          <span className="text-[12px] text-[var(--mk-ink-2)]">Rows with ⚠ land as waiting rows to finish in the table.</span>
          <span className="flex gap-[8px]">
            <button type="button" onClick={onCancel} className="h-[30px] rounded-full bg-[var(--mk-pill)] px-[14px] font-semibold hover:bg-[var(--mk-pill-hover)]">
              Cancel
            </button>
            <button type="button" disabled={ticked === 0} onClick={() => onAdd(rowsToAdd(rows))} className="h-[30px] rounded-full bg-[var(--mk-blue)] px-[14px] font-semibold text-white hover:bg-[var(--mk-blue-hover)] disabled:opacity-40">
              {addLabel(ticked)}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
