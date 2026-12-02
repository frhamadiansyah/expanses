import { formatMinor } from '@expanses/core';
import { dotRadius, joinFor, lineWidth, useChartShape } from '../../ui/chart-shape';
import { type ChartPoint, chartGeometry, shortMoney } from './value-chart';

/** Month-end values as a small area chart. Hand-drawn SVG: no chart library in this app. */
export function ValueChart({ values, labels, currency }: { values: number[]; labels: string[]; currency: string }) {
  // The device's chart shape: Thin is a finer line with sharp corners and a smaller dot on the last month.
  const shape = useChartShape();
  if (values.length === 0) return null;
  const chart = chartGeometry(values, labels);
  // Every month of a value has a figure — the gaps are a net-worth thing — so the geometry hands back one run.
  const points = chart.points.filter((point): point is ChartPoint => point !== null);
  return (
    <svg viewBox={`0 0 ${chart.width} ${chart.height}`} className="h-auto w-full" role="img" aria-label="Value over the last 12 months">
      {chart.ticks.map((tick) => (
        <g key={tick.value}>
          <line x1={74} x2={chart.width - 16} y1={tick.y} y2={tick.y} stroke="#e2e8f0" strokeWidth={1} fill="none" />
          <text x={66} y={tick.y + 4} textAnchor="end" fill="#64748b" fontSize={11}>
            {shortMoney(tick.value, currency)}
          </text>
        </g>
      ))}
      {points.map((point) => (
        <text key={point.label + point.x} x={point.x} y={chart.height - 8} textAnchor="middle" fill="#64748b" fontSize={11}>
          {point.label}
        </text>
      ))}
      {chart.areas.map((area, index) => (
        <path key={`area-${index}`} d={area} fill="var(--chart-main)" fillOpacity={0.12} stroke="none" />
      ))}
      {chart.runs.map((run, index) => (
        <polyline
          key={`run-${index}`}
          points={run}
          fill="none"
          stroke="var(--chart-main)"
          strokeWidth={lineWidth(shape, 2)}
          strokeLinejoin={shape === 'thin' ? joinFor(shape) : undefined}
          data-testid="value-chart-line"
          data-shape={shape}
        />
      ))}
      {chart.last && <circle cx={chart.last.x} cy={chart.last.y} r={dotRadius(shape, 4)} fill="var(--chart-main)" stroke="var(--ph-surface)" strokeWidth={2} />}
      {points.map((point) => (
        <title key={`t-${point.label}`}>{`${point.label}: ${formatMinor(point.value, currency)}`}</title>
      ))}
    </svg>
  );
}
