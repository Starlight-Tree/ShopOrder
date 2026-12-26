import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ContactOrderCard } from '../../../../../src/components/staff/ContactOrderCard';
import { ApiUnavailable, Notice } from '../../../../../src/components/staff/Notices';
import { StaffContact } from '../../../../../src/components/staff/StaffContact';
import { loadThread } from '../../../../../src/contact/api';
import { KeepShown } from '../../../../../src/contact/KeepShown';
import type { ContactThread } from '../../../../../src/contact/types';
import type { Fulfillment } from '../../../../../src/lib/contract';
import { isValidPublicId } from '../../../../../src/lib/public-id';
import { SHOP_TIME_ZONE } from '../../../../../src/lib/shop/format';
import { COURIER_HOME } from '../../../../../src/lib/staff/courier';
import { DISPATCH_STATUSES, parseOffsetHours } from '../../../../../src/lib/staff/dispatch';
import { MSG } from '../../../../../src/lib/staff/messages';
import { loadOrderBrief, type StaffOrderBrief } from '../../../../../src/lib/staff/order-brief';
import { requireStaff } from '../../../../../src/lib/staff/session';
import { assistAction, sendMessageAction } from './actions';

export const metadata = { title: '連絡' };

const DELIVERY_EVENTS = ['assigned', 'picked_up', 'delivering', 'delivered', 'delivery_failed'];

/** 注文の要点が取れない（終わった注文）ときは、配達の状態を通ったかで見分ける */
function fulfillmentOf(order: StaffOrderBrief | null, thread: ContactThread | null): Fulfillment {
  if (order) return order.delivery ? 'delivery' : 'pickup';
  return thread?.items.some((i) => i.type === 'event' && DELIVERY_EVENTS.includes(i.status)) ? 'delivery' : 'pickup';
}

export default async function StaffContactPage({ params }: { params: Promise<{ publicId: string }> }) {
  const auth = await requireStaff();
  if (!auth) return <KeepShown failure={<ApiUnavailable href="/staff" />}>{null}</KeepShown>;
  const { token, staff } = auth;
  if (staff.role === 'courier') redirect(COURIER_HOME);

  const { publicId } = await params;
  const [loaded, order] = isValidPublicId(publicId)
    ? await Promise.all([loadThread({ side: 'store', staffToken: token }, publicId), loadOrderBrief(token, publicId)])
    : [{ state: 'missing' } as const, null];
  if (loaded.state === 'unauthorized') redirect('/staff/expired');
  if (loaded.state === 'missing' || loaded.state === 'forbidden') {
    return (
      <Notice title={loaded.state === 'missing' ? '注文が見つかりません' : MSG.forbidden}>
        <p>
          <Link className="st-btn st-btn-secondary" href="/staff">
            ボードへ戻る
          </Link>
        </p>
      </Notice>
    );
  }

  const thread = loaded.state === 'ok' ? loaded.data : null;
  const toDispatch = order?.delivery && (DISPATCH_STATUSES as readonly string[]).includes(order.status);
  return (
    <KeepShown failure={null}>
      <div className="th-titlebar">
        <h1>{order ? `受け取り番号 ${order.pickup_no}` : `注文番号 ${publicId}`} の連絡</h1>
        <Link className="st-btn st-btn-secondary" href={toDispatch ? '/staff/dispatch' : '/staff'}>
          {toDispatch ? '配車へ戻る' : 'ボードへ戻る'}
        </Link>
      </div>
      <StaffContact publicId={publicId} fulfillment={fulfillmentOf(order, thread)} thread={thread} timeZone={SHOP_TIME_ZONE} sendAction={sendMessageAction} assistAction={assistAction}>
        {order ? (
          <ContactOrderCard
            order={order}
            placedAt={thread?.items.find((i) => i.type === 'event' && i.status === 'placed')?.at ?? null}
            now={new Date().toISOString()}
            utcOffsetHours={parseOffsetHours(process.env.LOCAL_UTC_OFFSET_HOURS)}
          />
        ) : null}
      </StaffContact>
    </KeepShown>
  );
}
