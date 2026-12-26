'use client';
import { useRouter } from 'next/navigation';
import { useId, useTransition } from 'react';
import { UnreadBadge, useReadOnView, useUnreadMessages } from '../../contact/NoticeProvider';
import { threadIntro } from '../../contact/text';
import { Thread } from '../../contact/Thread';
import type { ContactThread, SendAction } from '../../contact/types';
import { COURIER_HOME } from '../../lib/staff/courier';
import { COURIER_MSG } from '../../lib/staff/courier-messages';
import type { CourierDelivery } from '../../lib/staff/delivery-types';
import { Notice } from '../staff/Notices';

/** 最初に出す件数。長い時系列で、入力欄が下に遠ざからないように */
const LATEST = 4;

type Props = {
  delivery: Pick<CourierDelivery, 'public_id' | 'store'>;
  open: boolean;
  thread: ContactThread | null;
  timeZone: string;
  onSend: SendAction;
};

/** 配達のカードの中で開く、お客さま・店との連絡。開いている 1 件は URL（?contact=）に持ち、その分だけをサーバーで読む */
export function DeliveryContact({ delivery, open, thread, timeZone, onSend }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const unread = useUnreadMessages(delivery.public_id);
  const panelId = useId();
  const titleId = useId();
  const { title, note } = threadIntro('courier', 'delivery', delivery.store.name);

  const toggle = () =>
    startTransition(() => {
      router.replace(open ? COURIER_HOME : `${COURIER_HOME}?contact=${encodeURIComponent(delivery.public_id)}`, { scroll: false });
    });

  return (
    <>
      <div className="cr-actions">
        <button type="button" className="st-btn st-btn-secondary cr-btn" aria-expanded={open} aria-controls={open ? panelId : undefined} aria-busy={pending || undefined} onClick={toggle}>
          {open ? (
            '連絡を閉じる'
          ) : (
            <>
              {title}
              <UnreadBadge count={unread} srOnly="sr-only" />
            </>
          )}
        </button>
      </div>
      {open ? (
        <section className="cr-panel" id={panelId} aria-labelledby={titleId}>
          <h2 id={titleId}>{title}</h2>
          <p className="muted">{note}</p>
          <Thread side="courier" publicId={delivery.public_id} fulfillment="delivery" thread={thread} timeZone={timeZone} sendAction={onSend} latest={LATEST} />
        </section>
      ) : null}
    </>
  );
}

/** もう自分の担当でない配達の連絡を開いたとき（お知らせを押して来る）。その旨を出し、その注文のお知らせを既読にする */
export function ContactGone({ publicId }: { publicId: string }) {
  const router = useRouter();
  useReadOnView(publicId);
  return (
    <Notice kind="info" title={COURIER_MSG.contactGone}>
      <button type="button" className="st-btn st-btn-secondary cr-btn cr-btn-small" onClick={() => router.replace(COURIER_HOME, { scroll: false })}>
        {COURIER_MSG.dismiss}
      </button>
    </Notice>
  );
}
