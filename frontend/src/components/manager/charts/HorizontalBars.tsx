'use client';
// 横棒（1 系列）。商品別の売上・在庫の残日数・廃棄の率・顧客の区分の人数・宅配の時間枠の予約に使う。Recharts は動的 import（LazyCharts）から。
// 色は CSS の変数だけ。注意の印（alert）は、色に加えて、名前の文字（呼び出し側が「（発注点割れ）」などを添える）でも伝える。
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis, type BarShapeProps, type TooltipContentProps } from 'recharts';
import { wrapLabel } from './wrapLabel';

/** text は、棒の右に書く数字（省略なら書かない） */
export type BarRow = { name: string; value: number | null; alert?: boolean; text?: string };
type Props = { rows: BarRow[]; unit: string; valueName: string; ariaLabel?: string; color?: string };

const LINE_HEIGHT = 14;
const LABEL_RIGHT_GAP = 6;

// 縦軸の名前。長い名前は折り返す（既定の 1 行表示は、長い品名が左で切れていた）。
function WrappedTick({ x, y, payload }: { x?: number | string; y?: number | string; payload?: { value?: string | number } }) {
  const lines = wrapLabel(String(payload?.value ?? ''));
  const right = Number(x ?? 0) - LABEL_RIGHT_GAP;
  const top = Number(y ?? 0) - ((lines.length - 1) * LINE_HEIGHT) / 2;
  return (
    <text x={right} y={top} textAnchor="end" fill="var(--mg-text)" fontSize={12}>
      {lines.map((line, i) => (
        <tspan key={i} x={right} dy={i === 0 ? '0.32em' : LINE_HEIGHT}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

function BarTooltip({ active, payload, unit, valueName }: TooltipContentProps & { unit: string; valueName: string }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload as BarRow | undefined;
  if (!row) return null;
  return (
    <div className="mg-tooltip" role="status">
      <p className="mg-tooltip-title">{row.name}</p>
      <p>
        {valueName}: <strong>{row.value === null ? '5 人未満' : `${row.value.toLocaleString('ja-JP')}${unit}`}</strong>
      </p>
    </div>
  );
}

// 既定の棒（Rectangle）のまま。自前の shape を渡すと、Recharts が幅 0 の棒を捨てなくなり、0 の行にも数字（text）が出る。
const bar = (props: BarShapeProps) => <Rectangle {...props} />;

export default function HorizontalBars({ rows, unit, valueName, color = 'var(--mg-series-1)' }: Props) {
  const labelled = rows.some((r) => r.text);
  const maxLines = Math.max(1, ...rows.map((r) => wrapLabel(r.name).length));
  const band = Math.max(34, maxLines * LINE_HEIGHT + 12);
  const height = Math.max(160, rows.length * band + 40);
  return (
    <div className="mg-chart" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: labelled ? 56 : 16, bottom: 0, left: 0 }} barCategoryGap={6}>
          <CartesianGrid stroke="var(--mg-grid)" horizontal={false} />
          <XAxis type="number" tick={{ fill: 'var(--mg-muted)', fontSize: 12 }} stroke="var(--mg-axis)" allowDecimals={false} />
          <YAxis type="category" dataKey="name" width={136} tick={WrappedTick} stroke="var(--mg-axis)" interval={0} />
          <Tooltip cursor={{ fill: 'var(--mg-hover)' }} content={(props: TooltipContentProps) => <BarTooltip {...props} unit={unit} valueName={valueName} />} />
          <Bar dataKey="value" radius={[0, 4, 4, 0]} isAnimationActive={false} shape={labelled ? bar : undefined}>
            {rows.map((r) => (
              <Cell key={r.name} fill={r.alert ? 'var(--mg-alert)' : color} />
            ))}
            {labelled ? <LabelList dataKey="text" position="right" fill="var(--mg-muted)" fontSize={12} /> : null}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
