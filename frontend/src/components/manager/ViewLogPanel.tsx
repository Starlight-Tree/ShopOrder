import Link from 'next/link';
import { shortCustomerId, VIEW_REASONS } from '../../lib/manager/customer-views';
import type { CustomerViewLog } from '../../lib/manager/types';
import { formatDateTime } from '../../lib/shop/format';

/** 操作履歴: だれが・いつ・どの区分や顧客を・どの理由で見たか（新しい順。50 件ずつ） */
export function ViewLogPanel({ log }: { log: CustomerViewLog }) {
  return (
    <section className="mg-card" aria-label="操作履歴">
      {log.items.length === 0 ? (
        <p className="mg-empty">まだ記録はありません。</p>
      ) : (
        <table className="mg-table">
          <caption className="sr-only">操作履歴</caption>
          <thead>
            <tr>
              <th scope="col">日時</th>
              <th scope="col">見た人</th>
              <th scope="col">見たもの</th>
              <th scope="col">理由</th>
            </tr>
          </thead>
          <tbody>
            {log.items.map((row) => (
              <tr key={row.id}>
                <th scope="row">{formatDateTime(row.at)}</th>
                <td data-label="見た人">{row.staff}</td>
                <td data-label="見たもの">{row.kind === 'customer' && row.customer_id ? `顧客 ${shortCustomerId(row.customer_id)}` : `「${row.label}」の一覧`}</td>
                <td data-label="理由">{VIEW_REASONS[row.reason]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {log.next_before === null ? null : (
        <div className="mg-pager">
          <Link href={`/manager/customers/log?before=${log.next_before}`} className="mg-btn">
            前の記録を見る
          </Link>
        </div>
      )}
    </section>
  );
}
