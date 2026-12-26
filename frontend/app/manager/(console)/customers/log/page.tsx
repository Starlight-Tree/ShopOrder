import Link from 'next/link';
import { blockedView, CustomersForbidden, failureView } from '../../../../../src/components/manager/Gate';
import { ViewLogPanel } from '../../../../../src/components/manager/ViewLogPanel';
import { getManagerContext, type Raw } from '../../../../../src/lib/manager/context';
import { loadCustomerViewLog } from '../../../../../src/lib/manager/customer-view-api';
import { parseCursor } from '../../../../../src/lib/manager/customer-views';
import { isAllStoreManager } from '../../../../../src/lib/staff/access';

export const metadata = { title: '操作履歴' };

export default async function CustomerViewLogPage({ searchParams }: { searchParams: Promise<Raw> }) {
  const ctx = await getManagerContext(searchParams);
  if (ctx.kind !== 'ok') return blockedView(ctx, '/manager/customers/log');
  if (!isAllStoreManager(ctx.staff)) return <CustomersForbidden />;
  const log = await loadCustomerViewLog(ctx.token, parseCursor((await searchParams).before));
  return (
    <>
      <div className="mg-pagehead">
        <h1>操作履歴</h1>
        <Link href="/manager/customers" className="mg-btn">
          顧客へ戻る
        </Link>
      </div>
      <p className="mg-note">個別の顧客を見た記録です。新しい順。書き換えたり消したりはできません。</p>
      {failureView(log, '操作履歴を読み込めませんでした') ?? (log.state === 'ok' ? <ViewLogPanel log={log.data} /> : null)}
    </>
  );
}
