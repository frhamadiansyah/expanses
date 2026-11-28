import { describe, expect, it } from 'vitest';
import { CATEGORY_PALETTES, chartRoles, chartVariables, contrastRatio, liftForDark, mixColours } from '../src/index';

describe('chart roles', () => {
  it('gives every palette five sources and one colour a role, light and dark', () => {
    for (const palette of CATEGORY_PALETTES) {
      for (const roles of [palette.chart.light, palette.chart.dark]) {
        expect(roles.sources).toHaveLength(5);
        for (const hex of [...roles.sources, ...Object.values(roles).filter((v): v is string => typeof v === 'string')]) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it('holds the approved colours (mockup 2026-11-28-all-charts-palette, iPhone I1)', () => {
    const iphone = chartRoles({ palette: 'iphone', dark: false });
    expect(iphone).toMatchObject({ main: '#007aff', mainLight: '#7fbfff', goal: '#34c759', income: '#5856d6', essential: '#ff3b30', lifestyle: '#ff9500', debts: '#34c759', good: '#34c759', bad: '#ff3b30' });
    expect(iphone.sources).toEqual(['#007aff', '#30b0c7', '#5856d6', '#af52de', '#32ade6']);
    const nusantara = chartRoles({ palette: 'nusantara', dark: false });
    expect(nusantara).toMatchObject({ main: '#283f7a', goal: '#5f7a3a', income: '#d9a441', essential: '#c0623b', trip: '#1f6f8b', good: '#2e8b72', warn: '#d9a441', bad: '#8b3a3a' });
    expect(chartRoles({ palette: 'balanced', dark: false })).toMatchObject({ main: '#b07aa1', mainLight: '#d9b5cf', goal: '#f28e2b', income: '#4e79a7' });
    expect(chartRoles({ palette: 'soft', dark: false })).toMatchObject({ main: '#ff6090', mainLight: '#ff9ec8', goal: '#22c3c3', income: '#b07cf0', bad: '#e8590c' });
  });

  it('lifts for a dark page as the categories do: iOS’s own dark colours for iPhone, liftForDark for the rest', () => {
    const iphone = chartRoles({ palette: 'iphone', dark: true });
    expect(iphone).toMatchObject({ main: '#0a84ff', good: '#30d158', bad: '#ff453a', warn: '#ff9f0a', income: '#5e5ce6', mainLight: '#7fbfff' });
    expect(iphone.sources[1]).toBe('#40c8e0');
    const nusantara = chartRoles({ palette: 'nusantara', dark: true });
    expect(nusantara.main).toBe(liftForDark('#283f7a'));
    expect(nusantara.main).not.toBe('#283f7a');
    expect(nusantara.warn).toBe('#d9a441');
  });

  it('unknown palettes draw in iPhone colours', () => {
    expect(chartRoles({ palette: 'nope' as never, dark: false })).toEqual(chartRoles({ palette: 'iphone', dark: false }));
  });
});

describe('chart variables', () => {
  it('names one property a role', () => {
    const vars = chartVariables({ palette: 'nusantara', dark: false });
    expect(vars['--chart-src-1']).toBe('#283f7a');
    expect(vars['--chart-src-5']).toBe('#3a7ca5');
    expect(vars['--chart-essential']).toBe('#c0623b');
    expect(vars['--chart-main-light']).toBe('#7fb3d5');
    expect(vars['--mean-good']).toBe('#2e8b72');
  });

  it('mixes the payday tints with white in light, with the dark card in dark', () => {
    expect(mixColours('#34c759', '#ffffff', 0.3)).toBe('#c2eecd');
    expect(chartVariables({ palette: 'iphone', dark: false })['--mean-good-tint']).toBe('#c2eecd');
    expect(chartVariables({ palette: 'iphone', dark: false })['--mean-bad-tint']).toBe('#ffbab7');
    expect(chartVariables({ palette: 'iphone', dark: true })['--mean-good-tint']).toBe(mixColours('#30d158', '#1c1c1e', 0.35));
    expect(mixColours('#000000', '#ffffff', 0)).toBe('#ffffff');
    expect(mixColours('#000000', '#ffffff', 1)).toBe('#000000');
  });

  it('writes good, watch and bad words in the palette colour only where they read on the card', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBe(1);
    const iphone = chartVariables({ palette: 'iphone', dark: false });
    // iOS green and orange on white are too pale for small words: today's inks stay.
    expect(iphone['--mean-good-ink']).toBe('var(--ph-up)');
    expect(iphone['--mean-warn-ink']).toBe('var(--ph-warn)');
    expect(iphone['--mean-bad-ink']).toBe('var(--ph-alarm)');
    // Nusantara's oxblood reads on white; its saffron does not.
    const nusantara = chartVariables({ palette: 'nusantara', dark: false });
    expect(nusantara['--mean-bad-ink']).toBe('#8b3a3a');
    expect(nusantara['--mean-warn-ink']).toBe('var(--ph-warn)');
    // On the dark card iOS's lifted green reads.
    expect(chartVariables({ palette: 'iphone', dark: true })['--mean-good-ink']).toBe('#30d158');
  });
});
