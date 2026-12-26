import { DeliveryPanel } from '../../../../src/components/manager/DeliveryPanel';
import { blockedView, failureView } from '../../../../src/components/manager/Gate';
import { PeriodNav } from '../../../../src/components/manager/PeriodNav';
import { ScopeSelect } from '../../../../src/components/manager/ScopeSelect';
import { getManagerContext, type Raw } from '../../../../src/lib/manager/context';
import { loadDelivery } from '../../../../src/lib/manager/loaders';
import { parseCount, parseGrain } from '../../../../src/lib/manager/params';

export const metadata = { title: '宅配' };

export default async function DeliveryPage({ searchParams }: { searchParams: Promise<Raw> }) {
  const ctx = await getManagerContext(searchParams);
  if (ctx.kind !== 'ok') return blockedView(ctx, '/manager/delivery');
  const params = await searchParams;
  const grain = parseGrain(params.grain, 'week'); // 1 日の宅配は数件なので、週で見る
  const count = parseCount(params.count, grain);
  const delivery = await loadDelivery(ctx.token, { storeId: ctx.storeId, grain, count });
  return (
    <>
      <h1>宅配</h1>
      {ctx.allStores && ctx.stores ? <ScopeSelect stores={ctx.stores} selectedId={ctx.storeId} /> : null}
      <PeriodNav basePath="/manager/delivery" store={ctx.storeId} grain={grain} count={count} />
      {failureView(delivery, '宅配の分析を読み込めませんでした') ?? (delivery.state === 'ok' ? <DeliveryPanel stats={delivery.data} /> : null)}
    </>
  );
}
