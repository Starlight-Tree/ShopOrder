import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LoadError } from '../../../../src/components/shop/LoadError';
import { OrderView } from '../../../../src/components/shop/OrderView';
import { loadThread } from '../../../../src/contact/api';
import { KeepShown } from '../../../../src/contact/KeepShown';
import { devToolsEnabled } from '../../../../src/lib/shop/dev-user';
import { noticeText } from '../../../../src/lib/shop/errors';
import { isValidPublicId } from '../../../../src/lib/public-id';
import { getOrder } from '../../../../src/lib/shop/queries';
import { getShopCtx } from '../../../../src/lib/shop/session';
import { sendMessageAction } from '../../../shop-actions/contact';
import { cancelOrderAction, payOrderAction } from '../../../shop-actions/orders';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'ご注文の状況' };

// 注文の状況: 状態は API の status から描く。受け取り番号を大きく、5 秒ごとに再取得（OrderAutoRefresh）
export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  if (!isValidPublicId(id)) notFound();
  const ctx = await getShopCtx();
  const [result, thread] = await Promise.all([getOrder(ctx, id), loadThread({ side: 'customer', ...ctx }, id)]);
  if (!result.ok) {
    if (result.status === 404) notFound();
    return <KeepShown failure={<LoadError error={result.error} status={result.status} />}>{null}</KeepShown>;
  }
  return (
    <KeepShown failure={null}>
      <OrderView
        order={result.data}
        serverNow={new Date().toISOString()}
        devTools={devToolsEnabled()}
        payAction={payOrderAction}
        cancelAction={cancelOrderAction}
        thread={thread.state === 'ok' ? thread.data : null}
        sendAction={sendMessageAction}
        notice={noticeText((await searchParams).notice)}
      />
      <p>
        <Link href="/orders" className="shop-link-btn">
          注文履歴へ
        </Link>
      </p>
    </KeepShown>
  );
}
