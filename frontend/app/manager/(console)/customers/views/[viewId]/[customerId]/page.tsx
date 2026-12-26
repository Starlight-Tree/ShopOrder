import { CustomerDetailPanel } from '../../../../../../../src/components/manager/CustomerDetailPanel';
import { blockedView, CustomersForbidden, viewFailure } from '../../../../../../../src/components/manager/Gate';
import { getManagerContext, type Raw } from '../../../../../../../src/lib/manager/context';
import { loadCustomerDetail } from '../../../../../../../src/lib/manager/customer-view-api';
import { parseCursor, viewHref } from '../../../../../../../src/lib/manager/customer-views';
import { isAllStoreManager } from '../../../../../../../src/lib/staff/access';

export const metadata = { title: '顧客' };

type Props = { params: Promise<{ viewId: string; customerId: string }>; searchParams: Promise<Raw> };

/** 1 人の顧客。この画面を描くたびに、API が操作履歴に 1 行足す（1 回の描画で、API を 1 回だけ呼ぶ） */
export default async function CustomerDetailPage({ params, searchParams }: Props) {
  const ctx = await getManagerContext(searchParams);
  if (ctx.kind !== 'ok') return blockedView(ctx, '/manager/customers');
  if (!isAllStoreManager(ctx.staff)) return <CustomersForbidden />;
  const { viewId, customerId } = await params;
  const customer = await loadCustomerDetail(ctx.token, viewId, customerId);
  // offset は、一覧へ戻ったときに同じ 10 人を出すため
  if (customer.state === 'ok') return <CustomerDetailPanel customer={customer.data} backHref={viewHref(viewId, parseCursor((await searchParams).offset) ?? 0)} />;
  return (
    <>
      <h1>顧客</h1>
      {viewFailure(customer, '顧客を読み込めませんでした')}
    </>
  );
}
