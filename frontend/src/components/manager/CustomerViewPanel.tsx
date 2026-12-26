import Link from 'next/link';
import { shortCustomerId, VIEW_REASONS, viewHref } from '../../lib/manager/customer-views';
import { axisLabel, DASH, lumi } from '../../lib/manager/series';
import type { CustomerView } from '../../lib/manager/types';

/** 理由を選んで開いた、区分の顧客の一覧（仮名 ID だけ。10 人ずつ） */
export function CustomerViewPanel({ view }: { view: CustomerView }) {
  const last = view.offset + view.items.length;
  const rest = view.customers - last;
  return (
    <>
      <div className="mg-pagehead">
        <h1>
          {view.label}の顧客（{view.customers.toLocaleString('ja-JP')} 人）
        </h1>
        <Link href="/manager/customers" className="mg-btn">
          区分へ戻る
        </Link>
      </div>
      <p className="mg-note">最後の注文が新しい順。回数と利用額は、直近 90 日の分です。選んだ理由: {VIEW_REASONS[view.reason]}</p>
      <section className="mg-card" aria-label={`${view.label}の顧客`}>
        <table className="mg-table">
          <caption className="sr-only">{view.label}の顧客</caption>
          <thead>
            <tr>
              <th scope="col">顧客（仮名 ID）</th>
              <th scope="col" className="num">
                最後の注文
              </th>
              <th scope="col" className="num">
                回数
              </th>
              <th scope="col" className="num">
                利用額
              </th>
              <th scope="col">よく使う店</th>
              <th scope="col">
                <span className="sr-only">操作</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {view.items.map((c) => (
              <tr key={c.id}>
                <th scope="row">
                  <span className="mg-id">{shortCustomerId(c.id)}</span>
                </th>
                <td className="num" data-label="最後の注文">
                  {axisLabel(c.last_order_date, 'day')}
                </td>
                <td className="num" data-label="回数">
                  {c.orders} 回
                </td>
                <td className="num" data-label="利用額">
                  {lumi(c.spend_lumi)}
                </td>
                <td data-label="よく使う店">{c.favorite_store ?? DASH}</td>
                <td>
                  {/* 先読みしない（1 人を開くたびに、操作履歴が増えるため） */}
                  <Link
                    href={`/manager/customers/views/${view.id}/${c.id}${view.offset > 0 ? `?offset=${view.offset}` : ''}`}
                    prefetch={false}
                    className="mg-btn"
                    aria-label={`顧客 ${shortCustomerId(c.id)} を開く`}
                  >
                    開く
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mg-pager">
          <p className="mg-muted">
            {view.customers.toLocaleString('ja-JP')} 人のうち {view.offset + 1}〜{last} 人目
          </p>
          <div className="mg-actions">
            {view.offset > 0 ? (
              <Link href={viewHref(view.id, Math.max(0, view.offset - view.limit))} className="mg-btn">
                前の {view.limit} 人
              </Link>
            ) : null}
            {rest > 0 ? (
              <Link href={viewHref(view.id, view.offset + view.limit)} className="mg-btn">
                次の {Math.min(rest, view.limit)} 人
              </Link>
            ) : null}
          </div>
        </div>
      </section>
    </>
  );
}
