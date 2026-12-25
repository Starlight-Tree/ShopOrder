'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { StaffAction, StaffOrder } from '../../lib/contract';
import { DEFAULT_UTC_OFFSET_HOURS, DELIVERY_STATUS_LABELS, deliveryOf, slotText } from '../../lib/staff/dispatch';
import { DISPATCH_MSG } from '../../lib/staff/dispatch-messages';
import { MSG } from '../../lib/staff/messages';
import { actionButtons, elapsedMinutes, formatElapsed, isOverdue, OVERDUE_MINUTES } from '../../lib/staff/orders';
import { OrderItems } from './BoardParts';
import { CancelForm } from './dispatch/CancelForm';

type Props = {
  order: StaffOrder;
  /** 表示の基準の時刻（サーバーの現在。5 秒ごとの取り直しで進む）。クライアントの時計は使わない */
  now: string;
  /** 宅配の枠の時刻を出すための、店のローカル時刻の UTC からの差（時間） */
  utcOffsetHours?: number;
  busy: boolean;
  /** 遷移を実行する。成功したら true */
  onAct: (order: StaffOrder, action: StaffAction, reason?: string) => Promise<boolean>;
};

/**
 * 注文 1 件のカード。顧客の個人情報は出さない（受け取り番号・品・経過時間・操作だけ）。
 * 注文の内容（order）のうち、ここで描く項目だけを使う。
 * 宅配の注文には「宅配」の印・配達の状態・枠の時刻を添える。操作は allowed_actions だけに従う（宅配は complete が無く、配達員の割り当ては配車ボードで行う）。
 */
export function OrderCard({ order, now, utcOffsetHours = DEFAULT_UTC_OFFSET_HOURS, busy, onAct }: Props) {
  const delivery = deliveryOf(order);
  const minutes = elapsedMinutes(order.placed_at, now);
  // 「注文から 10 分超」は、店頭の受け取りの目安。宅配は枠の時刻で動くので、強調しない
  const overdue = delivery === null && isOverdue(minutes);
  const buttons = actionButtons(order.allowed_actions ?? []);
  const [cancelOpen, setCancelOpen] = useState(false);
  // 調理を始めると原材料を使うので、取り消しても在庫は戻らない
  const stockUsed = order.status === 'preparing' || order.status === 'ready';
  const cancelHint = !stockUsed ? MSG.cancelHintHeld : delivery ? DISPATCH_MSG.cancelHint : MSG.cancelHintUsed;

  return (
    <li className={`st-card${overdue ? ' is-overdue' : ''}`} data-status={order.status}>
      <article aria-label={`受け取り番号 ${order.pickup_no}`}>
        <div className="st-card-head">
          <p className="st-pickup">
            <span className="st-pickup-label">受け取り番号</span>
            <span className="st-pickup-no">{order.pickup_no}</span>
          </p>
          <p className="st-elapsed">
            <span className="st-elapsed-label">経過</span>
            <span className="st-elapsed-value">{formatElapsed(minutes)}</span>
            {overdue ? <span className="tag tag-warn">{OVERDUE_MINUTES} 分超</span> : null}
          </p>
        </div>
        {delivery ? (
          <p className="st-delivery-mark">
            <span className="tag tag-delivery">宅配</span>
            {/* 配達の状態は、割り当てが始まる ready からだけ出す（受付〜調理中は delivery.status が pending のままで、「割り当て待ち」と出すと、いま割り当てる段階だと読めてしまう） */}
            {order.status === 'ready' || delivery.status !== 'pending' ? <span className="tag">{DELIVERY_STATUS_LABELS[delivery.status] ?? delivery.status}</span> : null}
            <span className="st-delivery-slot">枠 {slotText(delivery.slot, now, utcOffsetHours)}</span>
            {order.status === 'ready' ? (
              <Link className="st-delivery-link" href="/staff/dispatch">
                配車で割り当てる
              </Link>
            ) : null}
          </p>
        ) : null}
        <OrderItems items={order.items} />
        {buttons.length > 0 ? (
          <div className="st-actions">
            {buttons.map((b) =>
              b.action === 'cancel' ? (
                <button
                  key={b.action}
                  type="button"
                  className="st-btn st-btn-danger-outline"
                  disabled={busy}
                  aria-expanded={cancelOpen}
                  onClick={() => setCancelOpen((v) => !v)}
                >
                  {b.label}
                </button>
              ) : (
                <button key={b.action} type="button" className="st-btn st-btn-primary" disabled={busy} onClick={() => void onAct(order, b.action)}>
                  {b.label}
                </button>
              ),
            )}
          </div>
        ) : null}
        {cancelOpen ? (
          <CancelForm
            busy={busy}
            hint={cancelHint}
            onSubmit={(reason) => onAct(order, 'cancel', reason)}
            onClose={() => setCancelOpen(false)}
          />
        ) : null}
      </article>
    </li>
  );
}
