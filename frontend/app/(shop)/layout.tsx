import type { ReactNode } from 'react';
import { DevUserForm } from '../../src/components/shop/DevUserForm';
import { ShopFooter } from '../../src/components/shop/ShopFooter';
import { ShopHeader } from '../../src/components/shop/ShopHeader';
import { loadNotices } from '../../src/contact/api';
import { NoticePolling, NoticeProvider } from '../../src/contact/NoticeProvider';
import { devToolsEnabled } from '../../src/lib/shop/dev-user';
import { SHOP_TIME_ZONE } from '../../src/lib/shop/format';
import { loadCartCount } from '../../src/lib/shop/queries';
import { getShopCtx } from '../../src/lib/shop/session';
import '../../src/styles/shop.css';
import '../../src/styles/contact.css';
import { readNoticesAction } from '../shop-actions/contact';
import { setDevUserAction } from '../shop-actions/dev-user';

// 顧客の画面の共通の枠（ヘッダー・本文・フッター）。スタッフの画面（app/staff）は別の枠
export default async function ShopLayout({ children }: { children: ReactNode }) {
  const ctx = await getShopCtx();
  const [cartCount, notices] = await Promise.all([loadCartCount(ctx), loadNotices({ side: 'customer', ...ctx })]);
  return (
    <div className="shop-root">
      <a className="shop-skip" href="#main">
        本文へ移動
      </a>
      <NoticeProvider side="customer" feed={notices} timeZone={SHOP_TIME_ZONE} readAction={readNoticesAction} reloadUrl="/api/notifications">
        <NoticePolling />
        <ShopHeader cartCount={cartCount} />
        <main id="main" className="shop-main" tabIndex={-1}>
          {children}
        </main>
      </NoticeProvider>
      <ShopFooter>{devToolsEnabled() ? <DevUserForm action={setDevUserAction} current={ctx.devUser} /> : null}</ShopFooter>
    </div>
  );
}
