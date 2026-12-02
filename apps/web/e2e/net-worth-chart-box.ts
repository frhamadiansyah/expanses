import { expect, type Page } from '@playwright/test';

/** The six ranges under the Net worth chart, as the control names them. */
export const NET_WORTH_RANGES = ['6M', 'YTD', '1Y', '3Y', '5Y', 'ALL'] as const;
type Range = (typeof NET_WORTH_RANGES)[number];

/** The drawing's own width: the line view and the bars are both drawn 390 units across. */
const DRAWING_WIDTH = 390;

export interface ChartBoxReading {
  view: 'Line' | 'Bars';
  range: Range;
  /** The white band's height: figure, change, caption, drawing and range control. */
  box: number;
  /** Where the drawing starts inside the band, and how tall it is drawn. */
  top: number;
  drawing: number;
}

/**
 * Every range in both views, read on the Net worth page (owner, 2 Dec 2026: the chart is one height whichever range and
 * view is picked). Waits for each range's own months to be drawn — a longer range reads more month-ends, and until they
 * arrive the last range's stay on screen — then measures the band and the drawing in it. `all` is how many months the
 * ALL range draws for the data the caller recorded.
 *
 * With `edges`, the line view's line runs edge to edge in every range of more than one month: its first month at x = 0
 * and its last at the drawing's right edge, on screen as well as in the drawing's own units.
 *
 * Ends where the page opens, Line and 6M, so a walk that carries on reads the page it expects.
 */
export async function readChartBoxPerRange(page: Page, { all, edges = false }: { all: number; edges?: boolean }): Promise<ChartBoxReading[]> {
  const thisMonth = await page.evaluate(() => new Date().getMonth() + 1);
  const months: Record<Range, number> = { '6M': 6, YTD: thisMonth, '1Y': 12, '3Y': 36, '5Y': 60, ALL: all };
  const views = page.getByRole('group', { name: 'Chart view' });
  const ranges = page.getByRole('radiogroup', { name: 'Range' });
  const band = page.getByTestId('chart-box');
  const seen: ChartBoxReading[] = [];
  for (const view of ['Line', 'Bars'] as const) {
    await views.getByRole('button', { name: view }).click();
    const drawing = page.getByTestId(view === 'Line' ? 'net-worth-line-view' : 'net-worth-bars');
    for (const range of NET_WORTH_RANGES) {
      const radio = ranges.getByRole('radio', { name: range });
      await radio.click();
      await expect(radio).toHaveAttribute('aria-checked', 'true');
      await expect(drawing).toHaveAttribute('data-months', String(months[range]), { timeout: 30_000 });
      const at = (await band.boundingBox())!;
      const drawn = (await drawing.boundingBox())!;
      seen.push({ view, range, box: at.height, top: drawn.y - at.y, drawing: drawn.height });

      if (edges && view === 'Line' && months[range] > 1) {
        const runs = await page
          .getByTestId('net-worth-line')
          .evaluateAll((lines) => lines.map((line) => (line.getAttribute('points') ?? '').trim().split(/\s+/).map((pair) => Number(pair.split(',')[0]))));
        const xs = runs.flat();
        expect(Math.min(...xs), `${range}: the line starts at the left edge`).toBe(0);
        expect(Math.max(...xs), `${range}: the line ends at the right edge`).toBe(DRAWING_WIDTH);
        // On screen too: the line's own box spans the drawing's.
        const line = (await page.getByTestId('net-worth-line').first().boundingBox())!;
        expect(Math.abs(line.x - drawn.x), `${range}: on screen, the line starts at the drawing's left`).toBeLessThanOrEqual(1);
        expect(Math.abs(line.x + line.width - (drawn.x + drawn.width)), `${range}: on screen, the line ends at the drawing's right`).toBeLessThanOrEqual(1);
      }
    }
  }
  await views.getByRole('button', { name: 'Line' }).click();
  await ranges.getByRole('radio', { name: '6M' }).click();
  await expect(page.getByTestId('net-worth-line-view')).toHaveAttribute('data-months', '6', { timeout: 30_000 });
  return seen;
}

/** Every reading the same as the first, to within a pixel: the band, where the drawing sits in it, and its height. */
export function expectOneHeight(seen: readonly ChartBoxReading[]) {
  const [first] = seen;
  expect(first).toBeDefined();
  for (const reading of seen) {
    const what = `${reading.view} ${reading.range}`;
    expect(Math.abs(reading.box - first!.box), `${what}: the box is ${reading.box}px, ${first!.view} ${first!.range} ${first!.box}px`).toBeLessThanOrEqual(1);
    expect(Math.abs(reading.top - first!.top), `${what}: the drawing starts ${reading.top}px down, not ${first!.top}px`).toBeLessThanOrEqual(1);
    expect(Math.abs(reading.drawing - first!.drawing), `${what}: the drawing is ${reading.drawing}px tall, not ${first!.drawing}px`).toBeLessThanOrEqual(1);
  }
}
