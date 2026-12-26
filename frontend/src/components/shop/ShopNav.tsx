'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NoticeBell } from '../../contact/NoticeBell';

type NavItem = { href: string; label: string; match: (path: string) => boolean };

const ITEMS: NavItem[] = [
  { href: '/', label: 'メニュー', match: (p) => p === '/' },
  { href: '/chat', label: '相談', match: (p) => p.startsWith('/chat') },
  { href: '/cart', label: 'カート', match: (p) => p === '/cart' || p.startsWith('/checkout') },
  { href: '/orders', label: '注文履歴', match: (p) => p.startsWith('/orders') },
  { href: '/addresses', label: 'お届け先', match: (p) => p.startsWith('/addresses') },
];

/** 今のページのリンクを判定する（テスト用に公開） */
export function isActive(pathname: string | null, href: string): boolean {
  const item = ITEMS.find((i) => i.href === href);
  return !!item && pathname !== null && item.match(pathname);
}

/** ヘッダーのメニュー・相談（チャット）・カート（点数）・注文履歴・お届け先（住所）・お知らせ。今のページに aria-current を付ける */
export function ShopNav({ cartCount }: { cartCount: number | null }) {
  const pathname = usePathname();
  return (
    <nav aria-label="メインメニュー" className="shop-nav">
      <ul>
        {ITEMS.map((item) => {
          const current = isActive(pathname, item.href);
          const isCart = item.href === '/cart';
          return (
            <li key={item.href}>
              <Link href={item.href} aria-current={current ? 'page' : undefined} className="shop-nav-link">
                {item.label}
                {isCart && cartCount !== null ? (
                  <>
                    <span className="shop-badge" aria-hidden="true">
                      {cartCount}
                    </span>
                    <span className="shop-sr-only">（{cartCount} 点）</span>
                  </>
                ) : null}
              </Link>
            </li>
          );
        })}
        <li>
          <NoticeBell />
        </li>
      </ul>
    </nav>
  );
}
