import { describe, expect, it } from 'vitest';
import { crc32, unzipStore, zipStore } from '../../lib/zip-store';
import { columnLetters, excelDay, exportFigure, exportFileName, exportTable, type ExportRow, majorOf, toCsv, toXlsx } from './table-export';

// Invented rows: places, figures and dates are made up.
const ROWS: ExportRow[] = [
  {
    date: '2026-12-04',
    description: 'Groceries at Toko Sinar',
    category: 'Groceries',
    paid: 'Bank Harapan',
    amount: { minor: -412_500, currency: 'IDR' },
    workspace: 'Family',
    event: '',
    goal: '',
    balance: { minor: 18_088_000, currency: 'IDR' },
    leftOut: false,
  },
  {
    date: '2026-12-05',
    description: 'Dinner, "anniversary"',
    category: 'Restaurants',
    paid: 'Harapan Visa ···· 4821',
    amount: { minor: -26_450, currency: 'USD' },
    workspace: 'Personal',
    event: 'Anniversary',
    goal: '',
    balance: null,
    leftOut: true,
  },
  { date: '2026-12-06', description: '=SUM(A1)', category: '', paid: '', amount: { minor: 150_000, currency: 'IDR' }, workspace: 'Family', event: '', goal: 'Holiday fund', balance: null, leftOut: false },
];

describe('Export…: CSV', () => {
  it('writes the columns as on screen, amounts as signed numbers beside their currency, dates as YYYY-MM-DD', () => {
    const csv = toCsv(exportTable(['date', 'description', 'category', 'paid', 'amount'], ROWS));
    expect(csv).toBe(
      '﻿' +
        'Date,Note,Category,Payment method,Amount,Currency,Left out\r\n' +
        '2026-12-04,Groceries at Toko Sinar,Groceries,Bank Harapan,-412500,IDR,\r\n' +
        '2026-12-05,"Dinner, ""anniversary""",Restaurants,Harapan Visa ···· 4821,-264.5,USD,Yes\r\n' +
        "2026-12-06,'=SUM(A1),,,150000,IDR,\r\n",
    );
  });

  it('follows the columns moved and the extra ones shown', () => {
    const csv = toCsv(exportTable(['amount', 'date', 'balance', 'goal'], ROWS.slice(0, 1).concat(ROWS[2]!)));
    expect(csv.split('\r\n')).toEqual(['﻿Amount,Currency,Left out,Date,Balance,Balance currency,Goal', '-412500,IDR,,2026-12-04,18088000,IDR,', '150000,IDR,,2026-12-06,,,Holiday fund', '']);
  });

  it('reads minor units in the currency’s own figure', () => {
    expect(majorOf(412_500, 'IDR')).toBe(412_500);
    expect(majorOf(-26_450, 'USD')).toBe(-264.5);
    expect(majorOf(1, 'USD')).toBe(0.01);
  });
});

describe('Export…: Excel (.xlsx)', () => {
  it('is a zip with a workbook, one sheet and its styles, every part’s checksum right', () => {
    const bytes = toXlsx(exportTable(['date', 'description', 'amount'], ROWS));
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const parts = unzipStore(bytes);
    expect(parts.map((part) => part.name)).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']);
    const sheet = new TextDecoder().decode(parts.find((part) => part.name === 'xl/worksheets/sheet1.xml')!.data);
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Date</t></is></c>');
    expect(sheet).toContain('<c r="D1" t="inlineStr" s="1"><is><t xml:space="preserve">Currency</t></is></c>');
    expect(sheet).toContain('<c r="E1" t="inlineStr" s="1"><is><t xml:space="preserve">Left out</t></is></c>');
    expect(sheet).toContain('<c r="E3" t="inlineStr"><is><t xml:space="preserve">Yes</t></is></c>');
    expect(sheet).toContain(`<c r="A2" s="2"><v>${excelDay('2026-12-04')}</v></c>`);
    expect(sheet).toContain('<c r="C2" s="3"><v>-412500</v></c>');
    expect(sheet).toContain('Dinner, &quot;anniversary&quot;');
    expect(sheet).toContain('<c r="C3" s="3"><v>-264.5</v></c>');
    // Opening and closing tags balance: a well-formed sheet.
    expect((sheet.match(/<row /g) ?? []).length).toBe(4);
    expect((sheet.match(/<\/row>/g) ?? []).length).toBe(4);
    const workbook = new TextDecoder().decode(parts.find((part) => part.name === 'xl/workbook.xml')!.data);
    expect(workbook).toContain('<sheet name="Transactions" sheetId="1" r:id="rId1"/>');
  });

  it('counts days as Excel does, and names columns past Z', () => {
    expect(excelDay('1900-03-01')).toBe(61);
    expect(excelDay('2026-12-04')).toBe(46360);
    expect(columnLetters(0)).toBe('A');
    expect(columnLetters(25)).toBe('Z');
    expect(columnLetters(26)).toBe('AA');
  });
});

describe('a row’s figure in the file', () => {
  it('is the real amount, spending below zero and money in above, a row left out of the report included and marked', () => {
    expect(exportFigure({ amountMinor: 412_500, currency: 'IDR', type: 'expense', excluded: false, deleted: false })).toEqual({ amount: { minor: -412_500, currency: 'IDR' }, leftOut: false });
    expect(exportFigure({ amountMinor: 264_000, currency: 'IDR', type: 'expense', excluded: true, deleted: false })).toEqual({ amount: { minor: -264_000, currency: 'IDR' }, leftOut: true });
    expect(exportFigure({ amountMinor: 9_000_000, currency: 'IDR', type: 'income', excluded: true, deleted: false })).toEqual({ amount: { minor: 9_000_000, currency: 'IDR' }, leftOut: true });
    // Money back on a purchase (a refund) is money in.
    expect(exportFigure({ amountMinor: -50_000, currency: 'IDR', type: 'expense', refund: true, excluded: false, deleted: false })).toEqual({ amount: { minor: 50_000, currency: 'IDR' }, leftOut: false });
  });
});

describe('the zip underneath', () => {
  it('stores files as they are and reads them back', () => {
    const enc = new TextEncoder();
    const files = [
      { name: 'a.txt', data: enc.encode('hello') },
      { name: 'dir/b.txt', data: enc.encode('Rp 412.500 · ok') },
    ];
    const back = unzipStore(zipStore(files));
    expect(back.map((file) => [file.name, new TextDecoder().decode(file.data)])).toEqual([
      ['a.txt', 'hello'],
      ['dir/b.txt', 'Rp 412.500 · ok'],
    ]);
    expect(crc32(enc.encode('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
  });
});

describe('the file’s name', () => {
  it('says the period, with nothing a file system refuses', () => {
    expect(exportFileName('December 2026', 'csv')).toBe('Cashflow December 2026.csv');
    expect(exportFileName('1/12 – 31/12', 'xlsx')).toBe('Cashflow 1-12 – 31-12.xlsx');
  });
});
