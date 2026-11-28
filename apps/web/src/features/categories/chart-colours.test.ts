import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chartVariables } from '@expanses/core';
import { describe, expect, it } from 'vitest';
import { applyChartColours, chartStyleSheet } from './chart-colours';

const tokens = readFileSync(fileURLToPath(new URL('../../ui/native/tokens.css', import.meta.url)), 'utf8');
const darkAt = tokens.indexOf('@media (prefers-color-scheme: dark)');

/** A custom property's value in the light `:root` or the dark block of tokens.css. */
const token = (name: string, dark: boolean) => {
  const part = dark ? tokens.slice(darkAt) : tokens.slice(0, darkAt);
  return part.match(new RegExp(`\\s${name}:\\s*([^;]+);`))?.[1]?.trim();
};

describe('the chart colours in tokens.css', () => {
  it('are iPhone colours, light and dark, exactly as core has them', () => {
    for (const dark of [false, true]) {
      for (const [name, value] of Object.entries(chartVariables({ palette: 'iphone', dark }))) expect(token(name, dark), `${name}${dark ? ' (dark)' : ''}`).toBe(value);
    }
  });

  it('draw the money flow and the payday days through them', () => {
    expect(token('--flow-src-1', false)).toBe('var(--chart-src-1)');
    expect(token('--flow-essential', false)).toBe('var(--chart-essential)');
    expect(token('--ph-day-under', false)).toBe('var(--mean-good-tint)');
    expect(token('--ph-day-over', false)).toBe('var(--mean-bad-tint)');
  });
});

describe('the chosen palette’s sheet', () => {
  it('holds the light colours, then the dark ones under the system’s dark appearance', () => {
    const sheet = chartStyleSheet('nusantara');
    expect(sheet.startsWith(':root:root{--chart-src-1:#283f7a;')).toBe(true);
    expect(sheet).toContain('--chart-main:#283f7a;');
    const dark = sheet.slice(sheet.indexOf('@media (prefers-color-scheme: dark)'));
    expect(dark).toContain(`--chart-main:${chartVariables({ palette: 'nusantara', dark: true })['--chart-main']};`);
  });

  it('is one style element, written again on a change', () => {
    const elements = new Map<string, { id: string; textContent: string }>();
    const doc = {
      head: { appendChild: (el: { id: string; textContent: string }) => void elements.set(el.id, el) },
      getElementById: (id: string) => elements.get(id) ?? null,
      createElement: () => ({ id: '', textContent: '' }),
    } as unknown as Document;
    applyChartColours('soft', doc);
    applyChartColours('nusantara', doc);
    expect(elements.size).toBe(1);
    expect(elements.get('chart-colours')!.textContent).toBe(chartStyleSheet('nusantara'));
    expect(() => applyChartColours('soft', undefined)).not.toThrow();
  });
});
