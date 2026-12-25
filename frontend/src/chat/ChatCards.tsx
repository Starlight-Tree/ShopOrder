'use client';

// 会話の中のカード。中身は、サーバーがツールの結果から作った値だけ（AI の文からは作らない）。
// 注文を確定できるのは、確認カード（ConfirmCard）のボタンだけ（docs/decisions/0003）。
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { ActionForm } from '../components/shop/ActionForm';
import { CheckoutDetails, OrderLines } from '../components/shop/CheckoutDetails';
import { SubmitButton } from '../components/shop/SubmitButton';
import { Totals } from '../components/shop/Totals';
import type { Cart, CheckoutProposal } from '../lib/contract';
import { formatLumi } from '../lib/format';
import { PIN_PREVIEW } from '../lib/shop/delivery-labels';
import { formatClock, formatDateTime } from '../lib/shop/format';
import { unavailableReasonText, variantLabel } from '../lib/shop/labels';
import { menuImageSrc } from '../lib/shop/menu-images';
import type { FormAction } from '../lib/shop/types';
import { itemButtonLabel, orderKeyOf, orderText } from './convert';
import type { ChatCard, ChatItem, ChatOrder, ChatThread } from './types';

const ASK_CONFIRM = '注文内容を確認';

export type CardContext = {
  /** ボタンから、決まった文を送る */
  onSend: (text: string) => void;
  /** 応答を待っている間・発言の上限のあとは、送るボタンを押せない */
  sendDisabled: boolean;
  /** 今も確定できる確認カードの提案 ID */
  currentProposalId: string | null;
  /** この会話の確認カードから、もう確定した注文 */
  placedOrders: NonNullable<ChatThread['placed_orders']>;
  confirmAction: FormAction;
  timeZone: string;
};

export function ChatCardView({ card, ctx }: { card: ChatCard; ctx: CardContext }) {
  switch (card.kind) {
    case 'products':
      return <ProductsCard items={card.items} ctx={ctx} />;
    case 'cart':
      return <CartCard cart={card.cart} ctx={ctx} />;
    case 'confirm':
      return <ConfirmCard proposal={card.proposal} ctx={ctx} />;
    case 'orders':
      return <OrdersCard title="これまでのご注文" orders={card.orders} ctx={ctx} />;
    case 'order':
      return <OrdersCard title="ご注文の状況" orders={[card.order]} ctx={ctx} />;
  }
}

function ProductsCard({ items, ctx }: { items: ChatItem[]; ctx: CardContext }) {
  return (
    <section className="shop-panel shop-chat-card" aria-label="メニューの候補">
      <ul className="shop-chat-items">
        {items.map((item) => (
          <ProductItem key={item.item_id} item={item} ctx={ctx} />
        ))}
      </ul>
      <p className="muted">押すと、その品を 1 つ頼みます。数は文で伝えてください。</p>
    </section>
  );
}

function ProductItem({ item, ctx }: { item: ChatItem; ctx: CardContext }) {
  const image = menuImageSrc(item.code);
  const reasons = [...new Set(item.variants.filter((v) => !v.available).map((v) => unavailableReasonText(v.unavailable_reason)))];
  const none = item.variants.every((v) => !v.available);
  return (
    <li className={image ? 'shop-chat-item' : 'shop-chat-item shop-chat-item-plain'}>
      {image ? (
        <div className="shop-item-thumb">
          <img src={image} alt="" width={1024} height={768} loading="lazy" decoding="async" />
        </div>
      ) : null}
      <div>
        <h3 className="card-title">{item.name}</h3>
        {item.allergens.length > 0 ? (
          <p className="notes">
            <span className="tag">含む: {item.allergens.join('・')}</span>
          </p>
        ) : null}
      </div>
      {reasons.length > 0 ? (
        <p className="shop-store-reason shop-chat-reason">
          {none ? '今は注文できません' : '押せないサイズは、今は注文できません'}（{reasons.join('、')}）
        </p>
      ) : null}
      <ul className="shop-chat-variants">
        {item.variants.map((v) => (
          <li key={v.variant_id}>
            <button
              type="button"
              className="shop-btn shop-btn-secondary"
              disabled={!v.available || ctx.sendDisabled}
              aria-label={itemButtonLabel(item, v)}
              onClick={() => ctx.onSend(orderText(item, v))}
            >
              <span>{variantLabel(v)}</span>
              <span className={v.available ? 'price' : undefined}>{formatLumi(v.price_lumi)}</span>
            </button>
          </li>
        ))}
      </ul>
    </li>
  );
}

function CartCard({ cart, ctx }: { cart: Cart; ctx: CardContext }) {
  const id = useId();
  const isDelivery = cart.fulfillment === 'delivery';
  return (
    <section className="shop-panel shop-chat-card" aria-labelledby={id}>
      <h2 id={id}>今のカート</h2>
      {cart.lines.length === 0 ? (
        <p className="muted">カートは空です。</p>
      ) : (
        <>
          <OrderLines lines={cart.lines.map((l) => ({ ...l, key: l.variant_id }))} />
          <Totals
            subtotalLumi={cart.subtotal_lumi}
            feeLumi={cart.delivery_fee_lumi}
            totalLumi={cart.total_lumi}
            delivery={isDelivery}
            feeKnown={!isDelivery || !!cart.delivery?.zone}
            compact={!isDelivery}
          />
          <div className="shop-actions">
            <button type="button" className="shop-btn shop-btn-primary" disabled={ctx.sendDisabled} onClick={() => ctx.onSend(ASK_CONFIRM)}>
              注文内容を確認する
            </button>
            <Link href="/cart" prefetch={false} className="shop-btn shop-btn-secondary">
              カートの画面で直す
            </Link>
          </div>
        </>
      )}
    </section>
  );
}

/** 期限（ISO 8601）を過ぎたか。最初の描画は「過ぎていない」にそろえ、画面に出てから時計を見る（サーバーの描画と食い違わせない） */
function useExpired(expiresAt: string): boolean {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const left = Date.parse(expiresAt) - Date.now();
    const timer = setTimeout(() => setExpired(true), Math.max(0, Number.isFinite(left) ? left : 0));
    return () => clearTimeout(timer);
  }, [expiresAt]);
  return expired;
}

function ConfirmCard({ proposal, ctx }: { proposal: CheckoutProposal; ctx: CardContext }) {
  const placed = ctx.placedOrders.find((o) => o.proposal_id === proposal.id);
  return placed ? <PlacedCard publicId={placed.public_id} totalLumi={proposal.total_lumi} /> : <OpenConfirmCard proposal={proposal} ctx={ctx} />;
}

/** 確定が済んだ確認。確定ボタンの代わりに、注文の画面へ案内する */
function PlacedCard({ publicId, totalLumi }: { publicId: string; totalLumi: number }) {
  return (
    <section className="shop-panel shop-chat-card" aria-label="ご注文内容の確認（注文済み）">
      <div className="shop-chat-order-head">
        <p>
          <span className="shop-tag-ok">注文済み</span> 注文番号 {publicId}
        </p>
        <p className="price">{formatLumi(totalLumi)}</p>
      </div>
      <div className="shop-actions">
        <Link href={`/orders/${encodeURIComponent(publicId)}`} prefetch={false} className="shop-btn shop-btn-secondary">
          注文の画面を開く
        </Link>
      </div>
    </section>
  );
}

function OpenConfirmCard({ proposal, ctx }: { proposal: CheckoutProposal; ctx: CardContext }) {
  const id = useId();
  const expired = useExpired(proposal.expires_at);
  const replaced = ctx.currentProposalId !== proposal.id;
  const until = formatClock(proposal.expires_at, ctx.timeZone);
  const isDelivery = proposal.fulfillment === 'delivery';
  return (
    <article className="shop-panel shop-checkout shop-chat-card" aria-labelledby={id}>
      <h2 id={id}>ご注文内容の確認</h2>
      <CheckoutDetails proposal={proposal} timeZone={ctx.timeZone} />
      {replaced ? (
        <p className="muted">このあとにカートか確認が新しくなったので、この確認からは注文できません。</p>
      ) : expired ? (
        <>
          <p className="shop-warn" role="status">
            注文内容の確認の有効期限が切れました。もう一度、注文内容を確認してください。
          </p>
          <div className="shop-actions">
            <button type="button" className="shop-btn shop-btn-primary" disabled>
              注文を確定する
            </button>
            <button type="button" className="shop-btn shop-btn-secondary" disabled={ctx.sendDisabled} onClick={() => ctx.onSend(ASK_CONFIRM)}>
              注文内容を確認しなおす
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted">
            「注文を確定する」を押すと、注文が確定し、在庫{isDelivery ? 'とお届けの時間枠' : ''}が一定時間確保されます。お支払い（模擬）は、次の画面で行います。
            {until ? `この確認は ${until} まで有効です。` : null}
          </p>
          {isDelivery ? <p className="muted">{PIN_PREVIEW}</p> : null}
          <ActionForm action={ctx.confirmAction} className="shop-confirm-form">
            <input type="hidden" name="proposal_id" value={proposal.id} />
            <input type="hidden" name="idempotency_key" value={orderKeyOf(proposal.id)} />
            <SubmitButton pendingLabel="確定しています…">注文を確定する</SubmitButton>
            <Link href="/cart" prefetch={false} className="shop-btn shop-btn-secondary">
              カートに戻る
            </Link>
          </ActionForm>
        </>
      )}
    </article>
  );
}

function OrdersCard({ title, orders, ctx }: { title: string; orders: ChatOrder[]; ctx: CardContext }) {
  const id = useId();
  return (
    <section className="shop-panel shop-chat-card" aria-labelledby={id}>
      <h2 id={id} className="shop-sr-only">
        {title}
      </h2>
      <ul className="shop-chat-items">
        {orders.map((o) => (
          <li key={o.public_id} className="shop-chat-order">
            <div className="shop-chat-order-head">
              <div className="shop-order-link">
                <span className="shop-order-no">
                  <span className="muted">受付番号</span>
                  <strong>{o.pickup_no}</strong>
                </span>
                <span className="shop-order-meta">
                  <span className="card-title">{o.store.name}</span>
                  <span className="muted">{formatDateTime(o.placed_at, ctx.timeZone)}</span>
                  <span className="muted">注文番号 {o.public_id}</span>
                </span>
              </div>
              <p>
                <span className={`shop-status-badge shop-status-${o.status}`}>{o.status_label}</span>
              </p>
            </div>
            <OrderLines lines={o.items.map((l, i) => ({ ...l, key: i }))} />
            <Totals subtotalLumi={o.total_lumi} feeLumi={0} totalLumi={o.total_lumi} compact />
            <div className="shop-actions">
              <Link
                href={`/orders/${encodeURIComponent(o.public_id)}`}
                prefetch={false}
                className={`shop-btn shop-btn-${o.status === 'placed' ? 'primary' : 'secondary'}`}
              >
                {o.status === 'placed' ? 'お支払いの画面へ' : '注文の画面を開く'}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
