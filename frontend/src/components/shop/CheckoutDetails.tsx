import type { CheckoutProposal } from '../../lib/contract';
import { formatLumi } from '../../lib/format';
import { fulfillmentText } from '../../lib/shop/delivery-labels';
import { slotLabel } from '../../lib/shop/delivery-view';
import { variantLabel } from '../../lib/shop/labels';
import { Totals } from './Totals';

/** 確認カードの中身（店・受け取り方法・品・送料・合計）。確認の画面とチャットで同じ物を出す */
export function CheckoutDetails({ proposal, timeZone }: { proposal: CheckoutProposal; timeZone?: string }) {
  const isDelivery = proposal.fulfillment === 'delivery';
  const delivery = isDelivery ? proposal.delivery : null;
  return (
    <>
      <dl className="shop-dl">
        <div>
          <dt>受け取る店</dt>
          <dd>{proposal.store.name}</dd>
        </div>
        <div>
          <dt>受け取り方法</dt>
          <dd>{fulfillmentText(proposal.fulfillment)}</dd>
        </div>
        {delivery ? (
          <>
            <div>
              <dt>お届け先</dt>
              <dd>{delivery.address ? `${delivery.address.label}（${delivery.address.area_name}）` : '未選択'}</dd>
            </div>
            <div>
              <dt>お届けの時間枠</dt>
              <dd>{delivery.slot ? slotLabel(delivery.slot, timeZone) : '未選択'}</dd>
            </div>
          </>
        ) : null}
      </dl>
      <OrderLines lines={proposal.lines.map((l) => ({ ...l, key: l.variant_id }))} />
      <Totals subtotalLumi={proposal.subtotal_lumi} feeLumi={proposal.delivery_fee_lumi} totalLumi={proposal.total_lumi} delivery={isDelivery} compact={!isDelivery} />
    </>
  );
}

type Line = { key: string | number; name: string; size: string; temperature: string; unit_price_lumi: number; qty: number; line_total_lumi: number };

/** 品の行（名前・サイズと温度・単価 × 数量・小計）。直す操作は付けない */
export function OrderLines({ lines }: { lines: Line[] }) {
  return (
    <ul className="shop-lines shop-lines-compact">
      {lines.map((l) => (
        <li key={l.key} className="shop-line shop-line-compact">
          <div className="shop-line-main">
            <p className="card-title">{l.name}</p>
            <p className="muted">
              {variantLabel(l)}・{formatLumi(l.unit_price_lumi)} × {l.qty}
            </p>
          </div>
          <p className="shop-line-total">{formatLumi(l.line_total_lumi)}</p>
        </li>
      ))}
    </ul>
  );
}
