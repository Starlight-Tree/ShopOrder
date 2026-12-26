'use client';
import { count, durationText, lumi, minutes, ordersCell, pct, slotBars, toDeliveryRows, type DeliveryRow } from '../../lib/manager/series';
import type { DeliveryStats, Duration, Grain } from '../../lib/manager/types';
import { ChartCard } from './ChartCard';
import { DeliveryMixChart, DurationLineChart, HorizontalBars } from './LazyCharts';
import { Notice } from './Notice';

const GRAIN_LABEL: Record<Grain, string> = { day: '日', week: '週', month: '月' };
const DOOR = '受付から到着まで';
const RIDE = '出発から到着まで';
// 線が 1 本も引けないときの案内。粗い粒度にまとめると、1 点あたりの件数が増える
const COARSER: Record<Grain, string> = { day: '「週」か「月」で見てください。', week: '「月」で見てください。', month: '' };

const hasLine = (d: Duration) => d.p50_minutes !== null;

/** 宅配の分析: 要点のタイル、店頭と宅配の推移、所要時間、区画、時間枠の予約。定義は docs/metrics.md「宅配」 */
export function DeliveryPanel({ stats }: { stats: DeliveryStats }) {
  if (!stats.delivers) {
    const names = stats.delivering_stores.map((s) => s.name);
    return (
      <Notice kind="info" title="この店は宅配をしていません。">
        {names.length > 0 ? (
          <p>
            宅配をしているのは、{names.join('・')}の {names.length} 店です。
          </p>
        ) : null}
      </Notice>
    );
  }
  const t = stats.total;
  const per = GRAIN_LABEL[stats.grain];
  const rows = toDeliveryRows(stats.points, stats.grain);
  const booked = stats.slots.reduce((n, s) => n + s.booked, 0);
  const capacity = stats.slots.reduce((n, s) => n + s.capacity, 0);
  return (
    <div>
      <section aria-label="宅配の要点">
        <ul className="mg-tiles">
          <Tile label="宅配の件数" value={count(t.delivery_orders, ' 件')} sub={`売上 ${lumi(t.delivery_sales_lumi)}（送料 ${lumi(t.delivery_fee_lumi)}）`} />
          <Tile label="宅配の比率" value={pct(t.delivery_share_pct)} sub={`注文 ${count(t.orders, ' 件')}のうち${stats.scope.all_stores ? '。宅配をしない店も含む' : ''}`} />
          <Tile
            label={DOOR}
            value={minutes(t.order_to_door.p50_minutes)}
            sub={t.order_to_door.p50_minutes === null ? '注文が少なすぎて出しません' : `半分がこの時間まで。9 割は ${minutes(t.order_to_door.p90_minutes)}まで`}
          />
          <Tile label="不在率" value={pct(t.absence_rate_pct)} sub={`届けに行った ${count(t.attempts, ' 回')}のうち ${count(t.absent, ' 回')}`} />
        </ul>
        <p className="mg-note">
          {stats.from} 〜 {stats.to} に受けて、届け終わった注文。
        </p>
      </section>

      <ChartCard
        title={`店頭と宅配の推移（${per}ごと）`}
        summary="受け取りが済んだ注文の数を、店頭と宅配で積み上げています。"
        chart={<DeliveryMixChart rows={rows} />}
        table={
          <table className="mg-table">
            <caption className="sr-only">店頭と宅配の推移（{per}ごと）</caption>
            <thead>
              <tr>
                <th scope="col">期間</th>
                <NumHeads names={['店頭', '宅配', '宅配の比率']} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} data-state={r.state}>
                  <th scope="row">{r.label}</th>
                  <Num label="店頭">{ordersCell(r.pickup, r.state)}</Num>
                  <Num label="宅配">{ordersCell(r.delivery, r.state)}</Num>
                  <Num label="宅配の比率">{pct(r.share)}</Num>
                </tr>
              ))}
            </tbody>
          </table>
        }
      />

      <ChartCard
        title={`配達の所要時間（${per}ごと）`}
        summary="半分の注文が届くまでの時間と、9 割の注文が届くまでの時間です。"
        chart={
          <>
            <div className="mg-duo">
              {[
                { title: DOOR, of: (r: DeliveryRow): Duration => r.door },
                { title: RIDE, of: (r: DeliveryRow): Duration => r.ride },
              ].map(({ title, of }) => (
                <div key={title}>
                  <h3>{title}（分）</h3>
                  {rows.some((r) => hasLine(of(r))) ? (
                    <DurationLineChart rows={rows.map((r) => ({ axis: r.axis, label: r.label, ...of(r) }))} />
                  ) : (
                    <p className="mg-empty">
                      {stats.min_sample} 件以上届いた{per}が無いので、線を出しません。{COARSER[stats.grain]}
                    </p>
                  )}
                </div>
              ))}
            </div>
            {rows.some((r) => hasLine(r.door) || hasLine(r.ride)) ? (
              <p className="mg-legend">
                <LineKey name="半分が届くまで（p50）" />
                <LineKey name="9 割が届くまで（p90）" dashed />
              </p>
            ) : null}
          </>
        }
        table={
          <table className="mg-table">
            <caption className="sr-only">配達の所要時間（{per}ごと。半分 / 9 割の注文が届くまで）</caption>
            <thead>
              <tr>
                <th scope="col">期間</th>
                <NumHeads names={[`${DOOR}（半分 / 9 割）`, `${RIDE}（半分 / 9 割）`]} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} data-state={r.state}>
                  <th scope="row">{r.label}</th>
                  <Num label={DOOR}>{durationText(r.door)}</Num>
                  <Num label={RIDE}>{durationText(r.ride)}</Num>
                </tr>
              ))}
            </tbody>
          </table>
        }
        note={`${DOOR}は、注文した日の枠で届いた注文だけです。遅い枠を選んだ注文も入るので、長めに出ます。${stats.min_sample} 件に満たない${per}は、線を出しません。`}
      />

      <section className="mg-card" aria-labelledby="mg-delivery-zones">
        <div className="mg-card-head">
          <h2 id="mg-delivery-zones">届け先の区画</h2>
        </div>
        <p className="mg-summary">所要時間は「半分 / 9 割」の注文が届くまで。</p>
        <table className="mg-table">
          <caption className="sr-only">届け先の区画</caption>
          <thead>
            <tr>
              <th scope="col">区画</th>
              <NumHeads names={['件数', '売上', DOOR, RIDE, '不在率']} />
            </tr>
          </thead>
          <tbody>
            {stats.zones.map((z) => (
              <tr key={z.zone_id}>
                <th scope="row">{z.name}</th>
                <Num label="件数">{count(z.delivery_orders, ' 件')}</Num>
                <Num label="売上">{lumi(z.delivery_sales_lumi)}</Num>
                <Num label={DOOR}>{durationText(z.order_to_door)}</Num>
                <Num label={RIDE}>{durationText(z.ride)}</Num>
                <Num label="不在率">{z.attempts > 0 ? `${pct(z.absence_rate_pct)}（${z.absent} / ${z.attempts} 回）` : pct(null)}</Num>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <ChartCard
        title="時間枠ごとの予約"
        summary={
          capacity > 0
            ? `枠の開始の時間ごとの、予約の件数です。合計は ${count(booked, ' 件')}で、受けられる ${count(capacity, ' 件')}の ${pct((booked / capacity) * 100)}です。`
            : 'この期間には、宅配の時間枠がありません。'
        }
        chart={stats.slots.length > 0 ? <HorizontalBars rows={slotBars(stats.slots)} unit=" 件" valueName="予約" color="var(--mg-series-2)" /> : <p className="mg-empty">時間枠がありません</p>}
        table={
          <table className="mg-table">
            <caption className="sr-only">時間枠ごとの予約</caption>
            <thead>
              <tr>
                <th scope="col">枠の開始</th>
                <NumHeads names={['予約', '受けられる件数', '埋まり具合']} />
              </tr>
            </thead>
            <tbody>
              {stats.slots.map((s) => (
                <tr key={s.hour}>
                  <th scope="row">{s.hour} 時台</th>
                  <Num label="予約">{count(s.booked, ' 件')}</Num>
                  <Num label="受けられる件数">{count(s.capacity, ' 件')}</Num>
                  <Num label="埋まり具合">{pct(s.fill_pct)}</Num>
                </tr>
              ))}
            </tbody>
          </table>
        }
      />
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <li className="mg-tile">
      <p className="mg-tile-label">{label}</p>
      <p className="mg-tile-value">{value}</p>
      <p className="mg-tile-sub">{sub}</p>
    </li>
  );
}

function NumHeads({ names }: { names: string[] }) {
  return names.map((n) => (
    <th key={n} scope="col" className="num">
      {n}
    </th>
  ));
}

/** 数字のセル。狭い幅では、label が見出しの代わりになる（manager.css） */
function Num({ label, children }: { label: string; children: string }) {
  return (
    <td className="num" data-label={label}>
      {children}
    </td>
  );
}

function LineKey({ name, dashed = false }: { name: string; dashed?: boolean }) {
  return (
    <span>
      <svg width="22" height="12" aria-hidden="true">
        <path d="M0 6h22" stroke="var(--mg-series-2)" strokeWidth="2.5" strokeDasharray={dashed ? '6 4' : undefined} />
      </svg>
      {name}
    </span>
  );
}
