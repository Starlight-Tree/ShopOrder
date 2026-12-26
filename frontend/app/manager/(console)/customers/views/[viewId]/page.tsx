import { CustomerViewPanel } from '../../../../../../src/components/manager/CustomerViewPanel';
import { blockedView, CustomersForbidden, viewFailure } from '../../../../../../src/components/manager/Gate';
import { getManagerContext, type Raw } from '../../../../../../src/lib/manager/context';
import { loadCustomerView } from '../../../../../../src/lib/manager/customer-view-api';
import { parseCursor } from '../../../../../../src/lib/manager/customer-views';
import { isAllStoreManager } from '../../../../../../src/lib/staff/access';

export const metadata = { title: '顧客の一覧' };

/** 区分の顧客の一覧。読み直しても、次の 10 人へ進んでも、操作履歴は増えない（増えるのは、理由を選んで開いたとき） */
export default async function CustomerViewPage({ params, searchParams }: { params: Promise<{ viewId: string }>; searchParams: Promise<Raw> }) {
  const ctx = await getManagerContext(searchParams);
  if (ctx.kind !== 'ok') return blockedView(ctx, '/manager/customers');
  if (!isAllStoreManager(ctx.staff)) return <CustomersForbidden />;
  const view = await loadCustomerView(ctx.token, (await params).viewId, parseCursor((await searchParams).offset) ?? 0);
  if (view.state === 'ok') return <CustomerViewPanel view={view.data} />;
  return (
    <>
      <h1>顧客の一覧</h1>
      {viewFailure(view, '顧客の一覧を読み込めませんでした')}
    </>
  );
}
