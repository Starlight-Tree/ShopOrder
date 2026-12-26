import Link from 'next/link';
import { SEGMENT_NOTES, shortCustomerId, VIEW_REASONS } from '../../lib/manager/customer-views';
import { axisLabel, DASH, lumi } from '../../lib/manager/series';
import type { CustomerDetail } from '../../lib/manager/types';
import { formatDateTime } from '../../lib/shop/format';
import { itemSpec } from '../../lib/staff/orders';

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <li className="mg-tile">
      <p className="mg-tile-label">{label}</p>
      <p className="mg-tile-value mg-tile-text">{value}</p>
      <p className="mg-tile-sub">{sub}</p>
    </li>
  );
}

/** 1 人の顧客（仮名 ID）: 要点・90 日の注文・この顧客を見た履歴。日付・店・品目・金額だけを出す */
export function CustomerDetailPanel({ customer, backHref }: { customer: CustomerDetail; backHref: string }) {
  const favorite = customer.favorite_item;
  return (
    <>
      <div className="mg-pagehead">
        <h1>
          顧客 <span className="mg-id">{shortCustomerId(customer.id)}</span>
        </h1>
        <Link href={backHref} className="mg-btn">
          一覧へ戻る
        </Link>
      </div>
      <p className="mg-note">仮名 ID で表示しています。この画面を開いたことは、操作履歴に残りました（理由: {VIEW_REASONS[customer.reason]}）。</p>
      <ul className="mg-tiles">
        <Tile label="区分" value={customer.label} sub={SEGMENT_NOTES[customer.segment]} />
        <Tile label="最後の注文" value={axisLabel(customer.last_order_date, 'day')} sub={`${customer.recency_days} 日前`} />
        <Tile label="注文の回数" value={`${customer.orders} 回`} sub="直近 90 日" />
        <Tile label="利用額" value={lumi(customer.spend_lumi)} sub="直近 90 日。送料込み" />
        <Tile label="いちばん頼む品" value={favorite?.name ?? DASH} sub={favorite ? `${favorite.qty} 個` : ''} />
      </ul>
      <section className="mg-card" aria-labelledby="mg-history">
        <div className="mg-card-head">
          <h2 id="mg-history">注文の履歴（直近 90 日）</h2>
        </div>
        {/* 空なのは、集計（api analytics-build）が、まだ注文の表を作っていないときだけ */}
        {customer.history.length === 0 ? (
          <p className="mg-empty">注文の履歴は、まだ集計されていません。</p>
        ) : (
          <table className="mg-table">
            <caption className="sr-only">注文の履歴</caption>
            <thead>
              <tr>
                <th scope="col">日付</th>
                <th scope="col">店</th>
                <th scope="col">受け取り方法</th>
                <th scope="col">品目</th>
                <th scope="col" className="num">
                  金額
                </th>
              </tr>
            </thead>
            <tbody>
              {customer.history.map((h, i) => (
                <tr key={i}>
                  <th scope="row">{axisLabel(h.date, 'day')}</th>
                  <td data-label="店">{h.store}</td>
                  <td data-label="受け取り方法">{h.fulfillment === 'delivery' ? '宅配' : '店頭'}</td>
                  <td data-label="品目">
                    <ul className="mg-items">
                      {h.items.map((item, n) => {
                        const spec = itemSpec(item);
                        return (
                          <li key={n}>
                            {item.name}
                            {spec ? `（${spec}）` : ''} × {item.qty}
                          </li>
                        );
                      })}
                    </ul>
                  </td>
                  <td className="num" data-label="金額">
                    {lumi(h.total_lumi)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="mg-card" aria-labelledby="mg-views">
        <div className="mg-card-head">
          <h2 id="mg-views">この顧客を見た履歴</h2>
          <Link href="/manager/customers/log" className="mg-btn">
            すべての操作履歴
          </Link>
        </div>
        <table className="mg-table">
          <caption className="sr-only">この顧客を見た履歴</caption>
          <thead>
            <tr>
              <th scope="col">日時</th>
              <th scope="col">見た人</th>
              <th scope="col">理由</th>
            </tr>
          </thead>
          <tbody>
            {customer.views.map((v, i) => (
              <tr key={i}>
                <th scope="row">{formatDateTime(v.at)}</th>
                <td data-label="見た人">{v.staff}</td>
                <td data-label="理由">{VIEW_REASONS[v.reason]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
