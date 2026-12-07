import { expect, type Route, test } from '@playwright/test';
import { YAHOO, yahooChart } from './listed-prices';
import { addHoldingFlow } from './securities';
import { todayIn } from './today';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  void page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
});

/** Yahoo's chart with dividends on these days (09:00 in Jakarta), in rupiah per share. */
const withDividends = (paid: { on: string; perShare: number }[]) => {
  const chart = yahooChart(6_150);
  const dividends = Object.fromEntries(
    paid.map(({ on, perShare }) => {
      const at = Date.parse(`${on}T02:00:00Z`) / 1000;
      return [String(at), { amount: perShare, date: at }];
    }),
  );
  return { chart: { ...chart.chart, result: [{ ...chart.chart.result[0], events: { dividends } }] } };
};

test('Passive income shows a year at today’s holdings, both yields, Month by month and who pays it, from Yahoo’s history', async ({ page }) => {
  // Gone ex 40 days ago: past the four weeks' wait, so late, and inside the two months a recorded dividend is matched in.
  const paidOn = await todayIn(page, 40);
  await page.route(YAHOO, (route: Route) =>
    route.fulfill({ json: route.request().url().includes('events=div') ? withDividends([{ on: paidOn, perShare: 50 }]) : yahooChart(6_150) }),
  );
  // Ten lots, owned well before the dividend: 1.000 shares × Rp 50 = Rp 50.000 a year, on Rp 8.750.000 put in.
  await addHoldingFlow(page, { search: 'BBCA', broker: { new: 'Stockbit' }, quantity: '10', price: '8.750', date: await todayIn(page, 400) });
  await page.getByRole('button', { name: 'Add holding' }).click();
  await expect(page.getByRole('heading', { name: 'BBCA' })).toBeVisible();

  // The Assets corner opens Passive income, where the dividends are read.
  await page.goto('/net-worth/assets');
  await page.getByRole('link', { name: 'Passive income', exact: true }).click();
  const hero = page.getByTestId('dividends-year');
  await expect(hero).toContainText('50.000');
  await expect(hero).toContainText('a month');
  await expect(page.getByText('Yield on cost', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Yield on cost', { exact: true })).toHaveText('0,6%');
  // The spending it covers explains itself behind an ⓘ, not a line always under the row.
  await expect(page.getByText(/spent in the last 12 months/)).toHaveCount(0);

  /*
   * Nothing recorded yet, and no dividend of BBCA ever recorded: it is expected four weeks after its ex-date, which
   * has passed — late, in the month the money should have arrived (owner, 7 Dec 2026). When that day fell last year,
   * this year has nothing of it.
   */
  const dueOn = await todayIn(page, 40 - 28);
  const thisYear = dueOn.slice(0, 4) === (await todayIn(page)).slice(0, 4);
  const month = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(new Date(`${dueOn}T00:00:00Z`));
  await expect(page.getByLabel('Received this year', { exact: true })).toHaveText(/^Rp\s?0$/);
  await expect(page.getByLabel('Still to come', { exact: true })).toHaveText(thisYear ? /50\.000/ : /^Rp\s?0$/);
  await expect(hero.getByTestId('income-month-paid')).toHaveCount(0);
  await expect(hero.getByTestId('income-month-due')).toHaveCount(thisYear ? 1 : 0);

  // Month by month: all twelve months under the card, and no sheet any more.
  const months = page.getByTestId('income-month');
  await expect(months).toHaveCount(12);
  await expect(page.getByText(`Month by month · ${(await todayIn(page)).slice(0, 4)}`)).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Month by month' })).toHaveCount(0);

  if (thisYear) {
    const row = months.filter({ hasText: month });
    await expect(row).toContainText('BBCA');
    await expect(row).toContainText('~Rp');
    // Its bar opens it, as the row does: the payment under it, late, and the bar pressed.
    const bar = hero.getByRole('button', { name: new RegExp(`^${month}, .*BBCA, opens payments$`) });
    await bar.click();
    await expect(bar).toHaveAttribute('aria-pressed', 'true');
    const payment = page.getByTestId('income-payment');
    await expect(payment).toHaveCount(1);
    await expect(payment.getByTestId('payment-late')).toHaveCount(1);
    await expect(payment).toContainText('estimate');
    // Tapped again, the month closes.
    await row.click();
    await expect(payment).toHaveCount(0);
    await row.click();

    // The late payment opens the Dividend form, filled in from the estimate; recorded, it is received.
    await payment.click();
    await expect(page.getByTestId('trade-prefill-note')).toContainText('Filled in from the expected payment');
    await expect(page.getByLabel('Amount before tax (IDR)')).toHaveValue(/50\.?000/);
    await page.getByRole('button', { name: 'Record', exact: true }).click();
    await expect(page.getByLabel('Received this year', { exact: true })).toHaveText(/50\.000/);
    await expect(page.getByLabel('Still to come', { exact: true })).toHaveText(/^Rp\s?0$/);
    await expect(hero.getByTestId('income-month-paid')).toHaveCount(1);
  }

  const payer = page.getByTestId('dividend-payer');
  await expect(payer).toHaveCount(1);
  await expect(payer).toContainText('BBCA');
  await expect(payer).toContainText('100%');
  await payer.click();
  await expect(page.getByRole('heading', { name: 'BBCA' })).toBeVisible();
});

test('a share Yahoo cannot answer for is named, not counted as paying nothing', async ({ page }) => {
  await page.route(YAHOO, (route: Route) => route.abort());
  await addHoldingFlow(page, { search: 'BBCA', broker: { new: 'Stockbit' }, quantity: '10', price: '8.750', date: await todayIn(page, 400) });
  await page.getByRole('button', { name: 'Add holding' }).click();
  await expect(page.getByRole('heading', { name: 'BBCA' })).toBeVisible();
  await page.goto('/net-worth/investments/dividends');
  await expect(page.getByText(/No dividend history could be read for BBCA/)).toBeVisible();
});
