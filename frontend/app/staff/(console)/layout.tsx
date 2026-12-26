import type { ReactNode } from 'react';
import { StaffHeader } from '../../../src/components/staff/StaffHeader';
import { loadNotices } from '../../../src/contact/api';
import { NoticeProvider } from '../../../src/contact/NoticeProvider';
import { SHOP_TIME_ZONE } from '../../../src/lib/shop/format';
import { COURIER_HOME } from '../../../src/lib/staff/courier';
import { storeLabel } from '../../../src/lib/staff/orders';
import { getSession, getStores } from '../../../src/lib/staff/session';
import { redirect } from 'next/navigation';
import { logoutAction, readNoticesAction } from './actions';

// 認証の門。Cookie をサーバーで読み、GET /api/staff/me で確かめる。トークンはクライアントへ渡さない。
// ・Cookie が無い → ログインへ
// ・API が 401 → Cookie を消す経路（/staff/expired）経由でログインへ
// ・API に聞けない（接続・5xx）→ Cookie は消さない。ヘッダーだけ省き、本文（page）は出す: page が「接続できません」を出す
//   （ここで本文ごと差し替えると、自動の更新が 1 回失敗しただけで、書きかけの連絡が消える）
// ・配達員 → 配達員の画面（/staff/courier）へ。調理ボード・在庫は、配達員の API 権限に無い
// layout は画面の移動（クライアント側）では再実行されないので、各 page でも requireStaff() で確かめる。
export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  if (session.kind === 'anonymous') redirect('/staff/login');
  if (session.kind === 'expired') redirect('/staff/expired');
  const staff = session.kind === 'ok' ? session.staff : null;
  if (staff?.role === 'courier') redirect(COURIER_HOME);
  // 店の決まっていない店長には、お知らせを出さない（どの店の分か決まらない）
  const token = session.kind === 'ok' && session.staff.store_id !== null ? session.token : null;
  const [stores, notices] = await Promise.all([staff ? getStores() : null, token ? loadNotices({ side: 'store', staffToken: token }) : null]);
  return (
    <NoticeProvider side="store" enabled={token !== null} feed={notices} timeZone={SHOP_TIME_ZONE} readAction={readNoticesAction}>
      {staff ? <StaffHeader staff={staff} storeName={storeLabel(staff, stores)} logoutAction={logoutAction} /> : null}
      <main id="st-main" className="st-main">
        {children}
      </main>
    </NoticeProvider>
  );
}
