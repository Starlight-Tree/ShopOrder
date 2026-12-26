'use client';
// 店頭と宅配の注文の数を積み上げた面グラフ。Recharts は動的 import（LazyCharts）から。
// 色は CSS の変数だけ。休業・未集計の点は値が null で、面が途切れる（0 とは別）。
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { ordersCell, pct, type DeliveryRow } from '../../../lib/manager/series';

type Props = { rows: DeliveryRow[] };

function MixTooltip({ active, label, payload, rows }: TooltipContentProps & { rows: DeliveryRow[] }) {
  if (!active || !payload?.length) return null;
  const row = rows.find((r) => r.axis === label);
  if (!row) return null;
  return (
    <div className="mg-tooltip" role="status">
      <p className="mg-tooltip-title">{row.label}</p>
      <p>
        宅配: <strong>{ordersCell(row.delivery, row.state)}</strong>
        {row.share === null ? null : `（${pct(row.share)}）`}
      </p>
      <p>
        店頭: <strong>{ordersCell(row.pickup, row.state)}</strong>
      </p>
    </div>
  );
}

export default function DeliveryMixChart({ rows }: Props) {
  return (
    <div className="mg-chart" style={{ height: 280 }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--mg-grid)" vertical={false} />
          <XAxis dataKey="axis" tick={{ fill: 'var(--mg-muted)', fontSize: 12 }} stroke="var(--mg-axis)" minTickGap={16} />
          <YAxis tick={{ fill: 'var(--mg-muted)', fontSize: 12 }} stroke="var(--mg-axis)" width={44} allowDecimals={false} />
          <Tooltip content={(props: TooltipContentProps) => <MixTooltip {...props} rows={rows} />} />
          <Legend wrapperStyle={{ color: 'var(--mg-text)', fontSize: 13 }} />
          <Area type="linear" dataKey="pickup" name="店頭" stackId="orders" stroke="var(--mg-series-1)" fill="var(--mg-series-1)" fillOpacity={0.35} strokeWidth={2} connectNulls={false} isAnimationActive={false} />
          <Area type="linear" dataKey="delivery" name="宅配" stackId="orders" stroke="var(--mg-series-2)" fill="var(--mg-series-2)" fillOpacity={0.35} strokeWidth={2} connectNulls={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
