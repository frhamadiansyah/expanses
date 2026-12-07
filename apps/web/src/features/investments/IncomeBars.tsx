import { barThickness, cornerFor, useChartShape } from '../../ui/chart-shape';

/** The drawing's box: the Cashflow trend's width, at well under half its height — twelve bars with nothing on them need no more. */
const WIDTH = 400;
const HEIGHT = 112;
const TICK_ROOM = 22;
/** Air over the tallest bar, so it never runs into the caption above it. */
const TOP = 8;
/** The still-to-come shade: the tint, faint, as Cashflow draws the period still under way. */
const TO_COME_OPACITY = 0.25;
/** The other bars while one month is open, as the mockup fades them (owner, 7 Dec 2026, D1). */
const FADED = 0.35;

const initialOf = (month: number) => new Intl.DateTimeFormat('en', { month: 'narrow', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month - 1, 1)));

export interface IncomeBarMonth {
  month: number;
  /** What was recorded as received in it. */
  paidMinor: number;
  /** What is still expected in it, late or not. */
  toComeMinor: number;
  /** The bar's name for a screen reader: "April, Rp 587.250, ABCD, opens payments". */
  label: string;
}

/**
 * This year's twelve months under the hero's figure, drawn as Cashflow draws its trend: a rounded bar per month on a
 * hairline, the month's initial under it, and nothing written on the bars. The months are the month the money arrives
 * (owner, 7 Dec 2026): what was received is the tint, what is still expected (late or not) the tint faint, drawn as the
 * whole bar with the received part over it.
 *
 * Each month that pays is a button over its own column: tapped, it opens that month in Month by month under the card
 * — its bar outlined in the selection orange, the others faded — and tapped again it closes (owner, 7 Dec 2026, D1 and
 * R2 "B"). A month with nothing in it has no button: it has nothing to open.
 */
export function IncomeBars({ months, open, onPick }: { months: readonly IncomeBarMonth[]; open: number | null; onPick: (month: number) => void }) {
  const base = HEIGHT - TICK_ROOM;
  const step = WIDTH / 12;
  // The device's chart shape: Thin bars are narrower with square tops, centred where the Pills bar stood.
  const shape = useChartShape();
  const width = barThickness(shape, step - step * 0.28);
  const gap = step - width;
  const rx = cornerFor(shape, Math.min(4, width / 3));
  const peak = Math.max(0, ...months.map((m) => m.paidMinor + m.toComeMinor));
  const height = (minor: number) => (peak > 0 ? Math.max(minor > 0 ? 2 : 0, (minor / peak) * (base - TOP)) : 0);

  return (
    <div className="relative" data-testid="income-months">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="block h-auto w-full" aria-hidden>
        {months.map((m, index) => {
          const x = index * step + gap / 2;
          const whole = height(m.paidMinor + m.toComeMinor);
          const paid = height(m.paidMinor);
          const faded = open !== null && open !== m.month;
          return (
            <g key={m.month} opacity={faded ? FADED : 1}>
              {m.toComeMinor > 0 && <rect data-testid="income-month-due" x={x} y={base - whole} width={width} height={whole} rx={rx} fill="var(--chart-income)" fillOpacity={TO_COME_OPACITY} />}
              {m.paidMinor > 0 && <rect data-testid="income-month-paid" x={x} y={base - paid} width={width} height={paid} rx={rx} fill="var(--chart-income)" />}
              {open === m.month && whole > 0 && (
                <rect data-testid="income-month-open" x={x - 2} y={base - whole - 2} width={width + 4} height={whole + 2} rx={rx + 1} fill="none" stroke="var(--ph-warn)" strokeWidth={2} />
              )}
            </g>
          );
        })}
        <line x1={0} x2={WIDTH} y1={base} y2={base} stroke="var(--ph-hair)" strokeWidth={1} />
        {months.map((m, index) => (
          <text
            key={m.month}
            x={index * step + step / 2}
            y={HEIGHT - 6}
            textAnchor="middle"
            fontSize={12}
            fontWeight={open === m.month ? 700 : 400}
            fill={open === m.month ? 'var(--ph-warn)' : 'var(--ph-ink-3)'}
          >
            {initialOf(m.month)}
          </text>
        ))}
      </svg>
      {months.map((m, index) =>
        m.paidMinor + m.toComeMinor > 0 ? (
          <button
            key={m.month}
            type="button"
            aria-label={m.label}
            aria-pressed={open === m.month}
            onClick={() => onPick(m.month)}
            className="ph-focus-inset absolute top-0 bottom-0"
            style={{ left: `${(index * 100) / 12}%`, width: `${100 / 12}%` }}
          />
        ) : null,
      )}
    </div>
  );
}
