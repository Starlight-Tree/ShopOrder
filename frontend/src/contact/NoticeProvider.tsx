'use client';

import { usePathname } from 'next/navigation';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { NoticeFeed, ReadAction, Side } from './types';

/** 顧客の画面で、お知らせだけを取り直す間隔（ミリ秒） */
export const NOTICE_POLL_MS = 30_000;

type Notices = {
  side: Side;
  /** null = まだ 1 回も読めていない */
  feed: NoticeFeed | null;
  timeZone: string;
  /** 出している一覧の分を既読にする。publicId があれば、その注文の分だけ。できたら true */
  markRead: (publicId?: string) => Promise<boolean>;
  reload: () => Promise<void>;
};

const NoticesContext = createContext<Notices | null>(null);

/** お知らせ。出さない画面では null */
export const useNotices = (): Notices | null => use(NoticesContext);

type Props = {
  side: Side;
  /** お知らせを出すか。店の決まっていない店長には出さない（既定は出す） */
  enabled?: boolean;
  /** サーバーの描画が読んだお知らせ。読めなければ null（前に読めた分を出し続ける） */
  feed: NoticeFeed | null;
  timeZone: string;
  readAction: ReadAction;
  /** お知らせだけを取り直す先（顧客の画面だけ。店と配達員は、画面の 5 秒ごとの更新で新しくなる） */
  reloadUrl?: string;
  children: ReactNode;
};

/** ヘッダーのお知らせ・カードの未読の数・開いた注文の既読が、同じ 1 つのお知らせを見るようにする */
export function NoticeProvider({ side, enabled = true, feed: received, timeZone, readAction, reloadUrl, children }: Props) {
  const [feed, setFeed] = useState(received);
  const [lastReceived, setLastReceived] = useState(received);
  if (lastReceived !== received) {
    setLastReceived(received);
    if (received) setFeed(received);
  }
  // 既読の前に頼んだ一覧が、あとから届いて未読に戻さないための番号
  const version = useRef(0);
  const upToId = feed && feed.items.length > 0 ? Math.max(...feed.items.map((i) => i.id)) : null;

  const markRead = useCallback(
    async (publicId?: string) => {
      if (upToId === null) return false;
      let result: Awaited<ReturnType<ReadAction>>;
      version.current += 1;
      try {
        result = await readAction({ upToId, publicId });
      } catch {
        result = null; // 通信の失敗
      }
      version.current += 1;
      if (!result) return false;
      const done = (id: string) => publicId === undefined || id === publicId;
      setFeed(
        (now) =>
          now && {
            unread: result.unread,
            items: now.items.map((i) => (i.id <= upToId && done(i.order.public_id) ? { ...i, read: true } : i)),
            unread_messages: now.unread_messages.filter((m) => !done(m.public_id)),
          },
      );
      return true;
    },
    [upToId, readAction],
  );

  const reload = useCallback(async () => {
    if (!reloadUrl) return;
    const started = version.current;
    const res = await fetch(reloadUrl, { cache: 'no-store' }).catch(() => null);
    const next = res?.ok ? ((await res.json().catch(() => null)) as NoticeFeed | null) : null;
    if (next && version.current === started) setFeed(next);
  }, [reloadUrl]);

  const value = useMemo(() => ({ side, feed, timeZone, markRead, reload }), [side, feed, timeZone, markRead, reload]);
  return <NoticesContext value={enabled ? value : null}>{children}</NoticesContext>;
}

/** 顧客の画面: 開いている間 30 秒ごと・画面を移ったとき・タブに戻ったときに、お知らせだけを取り直す */
export function NoticePolling() {
  const reload = useNotices()?.reload;
  const pathname = usePathname();
  const lastPath = useRef(pathname);

  useEffect(() => {
    if (lastPath.current === pathname) return; // 最初の表示の分は、サーバーの描画が読んでいる
    lastPath.current = pathname;
    void reload?.();
  }, [pathname, reload]);

  useEffect(() => {
    const reloadIfVisible = () => {
      if (document.visibilityState === 'visible') void reload?.();
    };
    const timer = setInterval(reloadIfVisible, NOTICE_POLL_MS);
    document.addEventListener('visibilitychange', reloadIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', reloadIfVisible);
    };
  }, [reload]);

  return null;
}

/** その注文の画面・連絡の欄を、見えている状態で開いているとき、その注文のお知らせを既読にする。できなければ、次の更新でやりなおす */
export function useReadOnView(publicId: string): void {
  const notices = useNotices();
  const feed = notices?.feed;
  const markRead = notices?.markRead;

  useEffect(() => {
    const unread = feed?.items.some((i) => !i.read && i.order.public_id === publicId) || feed?.unread_messages.some((m) => m.public_id === publicId);
    if (!unread || !markRead) return;
    const read = () => {
      if (document.visibilityState === 'visible') void markRead(publicId);
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [feed, markRead, publicId]);
}

/** 未読の数。0 件のときは出さない */
export function UnreadBadge({ count, srOnly }: { count: number; srOnly: string }) {
  if (count === 0) return null;
  return (
    <>
      <span className="nt-badge" aria-hidden="true">
        {count}
      </span>
      <span className={srOnly}>（未読 {count} 件）</span>
    </>
  );
}

/** その注文の、連絡の未読の数 */
export function useUnreadMessages(publicId: string): number {
  return useNotices()?.feed?.unread_messages.find((m) => m.public_id === publicId)?.count ?? 0;
}
