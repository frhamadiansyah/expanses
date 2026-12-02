import { currencyInfo } from '@expanses/core';
import { zipStore } from '../../lib/zip-store';
import { COLUMN_TITLE, type DeskColumn } from './desk-columns';
import { type ListRow, wholeLeftOut } from './list-model';

/*
 * Export… (E5, owner 2026-12-02): the Mac Cashflow table as a CSV or an Excel (.xlsx) file — the columns as on screen,
 * in their order (widths are the screen's alone); amounts as numbers, money in above zero and spending below it, each
 * beside its currency; dates as YYYY-MM-DD. Made here, from the rows the table already holds.
 */

/** One row as the export reads it: what each column's cell shows, its figures signed. */
export interface ExportRow {
  date: string;
  description: string;
  category: string;
  paid: string;
  /** Signed: spending below zero, money in above. */
  amount: { minor: number; currency: string } | null;
  workspace: string;
  event: string;
  goal: string;
  balance: { minor: number; currency: string } | null;
  /** Left out of the report (marked so): its real amount is still in the file, and "Yes" in Left out says so. */
  leftOut: boolean;
}

/**
 * A row's Amount as the file holds it: the real amount the bank moved — spending below zero, money in (income, money
 * back on a purchase) above — a row left out of the report included, and marked Left out, so the file matches the bank.
 */
export function exportFigure(row: Pick<ListRow, 'amountMinor' | 'currency' | 'type' | 'excluded' | 'deleted'> & { refund?: boolean }): { amount: { minor: number; currency: string }; leftOut: boolean } {
  const moneyIn = row.type === 'income' || !!row.refund;
  const size = Math.abs(row.amountMinor);
  return { amount: { minor: moneyIn ? size : size === 0 ? 0 : -size, currency: row.currency }, leftOut: wholeLeftOut(row, 'report') };
}

export type ExportCell = { text: string } | { number: number } | { date: string } | null;

export interface ExportTable {
  headers: string[];
  rows: ExportCell[][];
}

/** Minor units as the currency's own figure (IDR 412500 → 412500; USD 1250 → 12.5). */
export function majorOf(minor: number, currency: string): number {
  let exponent = 0;
  try {
    exponent = currencyInfo(currency).exponent;
  } catch {
    exponent = 2;
  }
  return Number((minor / 10 ** exponent).toFixed(exponent));
}

/** The headers and cells, column by column as on screen: Amount and Balance each followed by their currency. */
export function exportTable(columns: readonly DeskColumn[], rows: readonly ExportRow[]): ExportTable {
  const headers: string[] = [];
  for (const column of columns) {
    headers.push(COLUMN_TITLE[column]);
    if (column === 'amount') headers.push('Currency', 'Left out');
    if (column === 'balance') headers.push('Balance currency');
  }
  const cells = rows.map((row) => {
    const out: ExportCell[] = [];
    for (const column of columns) {
      if (column === 'amount' || column === 'balance') {
        const figure = row[column];
        out.push(figure ? { number: majorOf(figure.minor, figure.currency) } : null);
        out.push(figure ? { text: figure.currency } : null);
        if (column === 'amount') out.push(row.leftOut ? { text: 'Yes' } : null);
      } else if (column === 'date') out.push(row.date ? { date: row.date } : null);
      else out.push(row[column] ? { text: row[column] } : null);
    }
    return out;
  });
  return { headers, rows: cells };
}

/** A text cell that a spreadsheet would read as a formula is kept as words: a ' in front (OWASP's way). */
const safeText = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

function csvField(cell: ExportCell | string): string {
  const text = cell === null ? '' : typeof cell === 'string' ? cell : 'number' in cell ? String(cell.number) : 'date' in cell ? cell.date : safeText(cell.text);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The CSV: a byte-order mark (so Excel reads the words as UTF-8), commas, a line per row ending in CRLF. */
export function toCsv(table: ExportTable): string {
  const lines = [table.headers.map(csvField).join(','), ...table.rows.map((row) => row.map(csvField).join(','))];
  return `﻿${lines.map((line) => `${line}\r\n`).join('')}`;
}

const xml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // XML 1.0 has no place for most control characters: they are left out.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** "A", "B", … "Z", "AA": a column's letters. */
export function columnLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    out = String.fromCharCode(65 + rest) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** A day as Excel counts it: days since 30 Dec 1899. */
export function excelDay(iso: string): number {
  return Math.round((Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

function sheetXml(table: ExportTable): string {
  const rowXml = (cells: readonly (ExportCell | string)[], r: number, header: boolean) =>
    `<row r="${r}">${cells
      .map((cell, c) => {
        const ref = `${columnLetters(c)}${r}`;
        if (cell === null) return '';
        if (typeof cell === 'string') return `<c r="${ref}" t="inlineStr"${header ? ' s="1"' : ''}><is><t xml:space="preserve">${xml(cell)}</t></is></c>`;
        if ('number' in cell) return `<c r="${ref}" s="3"><v>${cell.number}</v></c>`;
        if ('date' in cell) return `<c r="${ref}" s="2"><v>${excelDay(cell.date)}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(cell.text)}</t></is></c>`;
      })
      .join('')}</row>`;
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetData>' +
    rowXml(table.headers, 1, true) +
    table.rows.map((row, i) => rowXml(row, i + 2, false)).join('') +
    '</sheetData></worksheet>'
  );
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '</cellXfs></styleSheet>';

/** The .xlsx: one sheet, the header row bold and kept in view, dates as real days shown YYYY-MM-DD. */
export function toXlsx(table: ExportTable, sheetName = 'Transactions'): Uint8Array {
  const enc = new TextEncoder();
  const name = xml(sheetName.slice(0, 31));
  return zipStore([
    {
      name: '[Content_Types].xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
          '</Types>',
      ),
    },
    {
      name: '_rels/.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
          '</Relationships>',
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          `<sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: enc.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
          '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
          '</Relationships>',
      ),
    },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(sheetXml(table)) },
    { name: 'xl/styles.xml', data: enc.encode(STYLES) },
  ]);
}

/** "Cashflow December 2026.csv": the period in the name, nothing a file system refuses. */
export function exportFileName(period: string, format: 'csv' | 'xlsx'): string {
  return `Cashflow ${period}`.replace(/[\\/:*?"<>|]+/g, '-').trim() + `.${format}`;
}

export const EXPORT_TYPE = {
  csv: 'text/csv;charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;
