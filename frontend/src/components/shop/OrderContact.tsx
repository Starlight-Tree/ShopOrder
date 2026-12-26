import { CONTACT_ID, threadIntro } from '../../contact/text';
import { Thread } from '../../contact/Thread';
import type { ContactThread, SendAction } from '../../contact/types';
import type { Order } from '../../lib/contract';
import { SHOP_TIME_ZONE } from '../../lib/shop/format';

/** 注文の画面のいちばん下: お店（宅配では配達員も）との連絡 */
export function OrderContact({ order, thread, sendAction }: { order: Pick<Order, 'public_id' | 'fulfillment'>; thread: ContactThread | null; sendAction: SendAction }) {
  const { title, note } = threadIntro('customer', order.fulfillment);
  return (
    <section className="shop-panel" id={CONTACT_ID} aria-labelledby="contact-title">
      <h2 id="contact-title">{title}</h2>
      {thread?.can_send ? <p className="muted">{note}</p> : null}
      <Thread side="customer" publicId={order.public_id} fulfillment={order.fulfillment} thread={thread} timeZone={SHOP_TIME_ZONE} sendAction={sendAction} />
    </section>
  );
}
