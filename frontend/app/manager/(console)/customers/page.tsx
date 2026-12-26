import Link from 'next/link';
import { CustomersPanel } from '../../../../src/components/manager/CustomersPanel';
import { blockedView, CustomersForbidden, failureView } from '../../../../src/components/manager/Gate';
import { isAllStoreManager } from '../../../../src/lib/staff/access';
import { getManagerContext, type Raw } from '../../../../src/lib/manager/context';
import { loadCustomers } from '../../../../src/lib/manager/loaders';
import { MGMSG } from '../../../../src/lib/manager/messages';
import { openSegmentAction } from './actions';

export const metadata = { title: '顧客' };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Raw> }) {
  const ctx = await getManagerContext(searchParams);
  if (ctx.kind !== 'ok') return blockedView(ctx, '/manager/customers');
  if (!isAllStoreManager(ctx.staff)) return <CustomersForbidden />;
  const customers = await loadCustomers(ctx.token);
  return (
    <>
      <div className="mg-pagehead">
        <h1>顧客（RFM・コホート）</h1>
        <Link href="/manager/customers/log" className="mg-btn">
          操作履歴を見る
        </Link>
      </div>
      <p className="mg-note">{MGMSG.purpose}</p>
      {failureView(customers, '顧客の分析を読み込めませんでした') ?? (customers.state === 'ok' ? <CustomersPanel customers={customers.data} openSegmentAction={openSegmentAction} /> : null)}
    </>
  );
}
