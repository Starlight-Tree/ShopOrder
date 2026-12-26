'use client';
// 所要時間の推移（実線 = 半分、点線 = 9 割の注文が届くまで）。Recharts は動的 import（LazyCharts）から。
// 件数が少なくて出せない点は値が null で、線が途切れる。前後が途切れた 1 点だけの値も見えるように、点を打つ。
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { count, minutes } from '../../../lib/manager/series';
import type { Duration } from '../../../lib/manager/types';

export type DurationRow = { axis: string; label: string } & Duration;
type Props = { rows: DurationRow[] };

function DurationTooltip({ active, label, payload, rows }: TooltipContentProps & { rows: DurationRow[] }) {
  if (!active || !payload?.length) return null;
  const row = rows.find((r) => r.axis === label);
  if (!row) return null;
  return (
    <div className="mg-tooltip" role="status">
      <p className="mg-tooltip-title">{row.label}</p>
      <p>
        9 割が届くまで: <strong>{minutes(row.p90_minutes)}</strong>
      </p>
      <p>
        半分が届くまで: <strong>{minutes(row.p50_minutes)}</strong>
      </p>
      <p>届いた注文: {count(row.count, ' 件')}</p>
    </div>
  );
}

export default function DurationLineChart({ rows }: Props) {
  const line = { type: 'linear', stroke: 'var(--mg-series-2)', strokeWidth: 2, connectNulls: false, isAnimationActive: false, dot: { r: 2, strokeDasharray: 'none' } } as const;
  return (
    <div className="mg-chart" style={{ height: 220 }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--mg-grid)" vertical={false} />
          <XAxis dataKey="axis" tick={{ fill: 'var(--mg-muted)', fontSize: 12 }} stroke="var(--mg-axis)" minTickGap={16} />
          <YAxis tick={{ fill: 'var(--mg-muted)', fontSize: 12 }} stroke="var(--mg-axis)" width={44} allowDecimals={false} />
          <Tooltip content={(props: TooltipContentProps) => <DurationTooltip {...props} rows={rows} />} />
          <Line {...line} dataKey="p90_minutes" name="9 割が届くまで" strokeDasharray="6 4" />
          <Line {...line} dataKey="p50_minutes" name="半分が届くまで" />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
