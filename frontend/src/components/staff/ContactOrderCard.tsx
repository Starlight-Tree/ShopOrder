import type { StaffOrderBrief } from '../../lib/staff/order-brief';
import { DELIVERY_STATUS_LABELS, slotText } from '../../lib/staff/dispatch';
import { elapsedMinutes, formatElapsed } from '../../lib/staff/orders';
import { OrderItems } from './BoardParts';

/** 連絡の画面の、注文のカード（操作は無い。受け取り番号・経過・宅配の枠・品・配達員） */
export function ContactOrderCard({ order, placedAt, now, utcOffsetHours }: { order: StaffOrderBrief; placedAt: string | null; now: string; utcOffsetHours: number }) {
  const { delivery } = order;
  return (
    <div className="st-card">
      <div className="st-card-head">
        <p className="st-pickup">
          <span className="st-pickup-label">受け取り番号</span>
          <span className="st-pickup-no">{order.pickup_no}</span>
        </p>
        {placedAt ? (
          <p className="st-elapsed">
            <span className="st-elapsed-label">経過</span>
            <span className="st-elapsed-value">{formatElapsed(elapsedMinutes(placedAt, now))}</span>
          </p>
        ) : null}
      </div>
      {delivery ? (
        <p className="st-delivery-mark">
          <span className="tag tag-delivery">宅配</span>
          {order.status === 'ready' || delivery.status !== 'pending' ? <span className="tag">{DELIVERY_STATUS_LABELS[delivery.status] ?? delivery.status}</span> : null}
          <span className="st-delivery-slot">枠 {slotText(delivery.slot, now, utcOffsetHours)}</span>
        </p>
      ) : null}
      <OrderItems items={order.items} />
      {delivery ? (
        <dl className="st-facts">
          <div>
            <dt>配達員</dt>
            <dd>{delivery.courier ? delivery.courier.name : '未割り当て'}</dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}
