import { useEffect, useState } from 'react';
import { saveBytes } from '../../lib/download';
import { cx } from '../../ui';
import { COLUMN_TITLE, type DeskColumn } from './desk-columns';
import { EXPORT_TYPE, exportFileName, type ExportRow, exportTable, toCsv, toXlsx } from './table-export';

/*
 * Export… (E5, owner 2026-12-02): the table's ⋯ menu opens this sheet — CSV or Excel (.xlsx), and Only rows shown (on
 * while a filter is on) — and Export hands the file over the app's own way (a download, or the share sheet in the app).
 */

export function ExportSheet({
  columns,
  shown,
  all,
  filtered,
  filterLine,
  period,
  onClose,
}: {
  columns: readonly DeskColumn[];
  /** The rows the table shows now, filters and all. */
  shown: () => ExportRow[];
  /** The period's rows before the column filters. */
  all: () => ExportRow[];
  /** Whether a filter is on: Only rows shown starts ticked then. */
  filtered: boolean;
  /** What is filtered, said after Only rows shown. */
  filterLine: string | null;
  period: string;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx');
  const [only, setOnly] = useState(filtered);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
  }, [onClose]);
  const run = async () => {
    const table = exportTable(columns, only ? shown() : all());
    const bytes = format === 'csv' ? new TextEncoder().encode(toCsv(table)) : toXlsx(table);
    try {
      await saveBytes(bytes, exportFileName(period, format), EXPORT_TYPE[format]);
      onClose();
    } catch {
      setError('The file could not be handed over. Try again.');
    }
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/25 p-[24px]" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Export" className="w-[min(420px,100%)] rounded-[14px] bg-[var(--mk-panel)] p-[18px] text-[13px] text-[var(--mk-ink)] shadow-[0_20px_60px_rgb(0_0_0/0.3),0_0_0_0.5px_rgb(0_0_0/0.12)]">
        <h2 className="mb-[12px] text-[15px] font-bold">Export</h2>
        <div role="radiogroup" aria-label="Format" className="mb-[12px] inline-flex rounded-[9px] bg-[var(--mk-seg)] p-[2px]">
          {(['csv', 'xlsx'] as const).map((one) => (
            <button
              key={one}
              type="button"
              role="radio"
              aria-checked={format === one}
              onClick={() => setFormat(one)}
              className={cx('rounded-[7px] px-[12px] py-[4px] text-[12.5px] font-semibold', format === one ? 'bg-[var(--mk-seg-on)] text-[var(--mk-seg-on-ink)] shadow-[var(--mk-seg-shadow)]' : 'text-[var(--mk-ink-2)]')}
            >
              {one === 'csv' ? 'CSV' : 'Excel (.xlsx)'}
            </button>
          ))}
        </div>
        <label className="flex items-start gap-[8px]">
          <input type="checkbox" checked={only} onChange={(event) => setOnly(event.target.checked)} className="mt-[2px]" />
          <span>
            Only rows shown
            {filterLine && <span className="text-[var(--mk-ink-2)]"> (filter on: {filterLine})</span>}
          </span>
        </label>
        <p data-testid="export-columns" className="mt-[8px] text-[12.5px] text-[var(--mk-ink-2)]">
          Columns as on screen: {columns.map((column) => COLUMN_TITLE[column]).join(' · ')}
        </p>
        {error && (
          <p role="alert" className="mt-[8px] text-[12.5px] text-[var(--mk-t-red)]">
            {error}
          </p>
        )}
        <div className="mt-[16px] flex justify-end gap-[8px]">
          <button type="button" onClick={onClose} className="h-[30px] rounded-full bg-[var(--mk-pill)] px-[14px] font-semibold hover:bg-[var(--mk-pill-hover)]">
            Cancel
          </button>
          <button type="button" onClick={() => void run()} className="h-[30px] rounded-full bg-[var(--mk-blue)] px-[14px] font-semibold text-white hover:bg-[var(--mk-blue-hover)]">
            Export
          </button>
        </div>
      </div>
    </div>
  );
}
