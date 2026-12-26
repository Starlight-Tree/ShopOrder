import { redirect } from 'next/navigation';
import { CourierBoard } from '../../../src/components/courier/CourierBoard';
import { loadThread } from '../../../src/contact/api';
import type { ContactThread } from '../../../src/contact/types';
import { isValidPublicId } from '../../../src/lib/public-id';
import { SHOP_TIME_ZONE } from '../../../src/lib/shop/format';
import { loadCourierDeliveries } from '../../../src/lib/staff/courier-loaders';
import type { CourierDelivery } from '../../../src/lib/staff/delivery-types';
import { parseOffsetHours } from '../../../src/lib/staff/dispatch';
import { loadErrorMessage, MSG } from '../../../src/lib/staff/messages';
import { requireStaff } from '../../../src/lib/staff/session';
import { courierAction, sendMessageAction } from './actions';

export const metadata = { title: '配達' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function CourierPage({ searchParams }: Props) {
  // layout は画面の移動（クライアント側）では再実行されないので、page でも確かめる
  const auth = await requireStaff();
  if (auth && auth.staff.role !== 'courier') redirect('/staff');

  // 一覧が取れなかったとき（API に聞けない・5xx・権限なし）も、画面は出す。null を渡すと、画面は、最後に取れた一覧を出し続ける
  let deliveries: CourierDelivery[] | null = null;
  let errorMessage: string = MSG.unreachable; // auth が null = API に聞けなかった
  // 連絡は、開いている 1 件（?contact=）の分だけ読む
  const { contact } = await searchParams;
  const contactId = isValidPublicId(contact) ? contact : null;
  let thread: ContactThread | null = null;
  let gone = false; // 404 = 担当を外れた・終わった配達。接続の失敗とは分ける
  if (auth) {
    const [loaded, contactLoaded] = await Promise.all([
      loadCourierDeliveries(auth.token),
      contactId ? loadThread({ side: 'courier', staffToken: auth.token }, contactId) : null,
    ]);
    if (loaded.state === 'unauthorized') redirect('/staff/expired');
    if (loaded.state === 'ok') deliveries = loaded.data;
    else errorMessage = loadErrorMessage(loaded);
    if (contactLoaded?.state === 'ok') thread = contactLoaded.data;
    gone = contactLoaded?.state === 'missing';
  }

  return (
    <>
      <h1>配達</h1>
      <CourierBoard
        deliveries={deliveries}
        errorMessage={errorMessage}
        now={new Date().toISOString()}
        offsetHours={parseOffsetHours(process.env.LOCAL_UTC_OFFSET_HOURS)}
        contact={contactId ? { publicId: contactId, thread, gone } : null}
        timeZone={SHOP_TIME_ZONE}
        onAct={courierAction}
        onSend={sendMessageAction}
      />
    </>
  );
}
