'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { UnreadBadge, useNotices } from './NoticeProvider';
import { SKIN } from './skin';
import { NOTICE_EMPTY, noticeHref, noticeMeta, noticeText } from './text';

/** ヘッダーのお知らせ（未読の数のボタンと、開くと出る一覧）。顧客・店・配達員で同じ。Esc と外側を押すと閉じる */
export function NoticeBell() {
  const notices = useNotices();
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!notices) return null;
  const { side, feed, timeZone, markRead } = notices;
  const skin = SKIN[side];
  const unread = feed?.unread ?? 0;

  async function readAll() {
    setFailed(false);
    if (await markRead()) button.current?.focus(); // 押したボタンが消えるので、フォーカスを戻す
    else setFailed(true);
  }

  return (
    <div
      ref={root}
      onBlur={(e) => {
        // Tab で一覧の外へ出たら閉じる（下の画面を隠したままにしない）
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        ref={button}
        className={skin.bell}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setFailed(false);
          setOpen((v) => !v);
        }}
      >
        お知らせ
        <UnreadBadge count={unread} srOnly={skin.srOnly} />
      </button>
      {open ? (
        <section className="nt-panel" id={panelId} aria-labelledby={titleId}>
          <div className="nt-head">
            <h2 className="nt-title" id={titleId}>
              お知らせ
            </h2>
            {unread > 0 ? (
              <button type="button" className={skin.secondary} onClick={() => void readAll()}>
                すべて既読にする
              </button>
            ) : null}
          </div>
          {failed ? (
            <p className="nt-failed" role="alert">
              既読にできませんでした。もう一度お試しください。
            </p>
          ) : null}
          {feed === null ? (
            <div className="nt-empty">
              <p>
                <strong>お知らせを読み込めませんでした</strong>
              </p>
              <p className="muted">しばらくしてから、もう一度開いてください。</p>
            </div>
          ) : feed.items.length === 0 ? (
            <div className="nt-empty">
              <p>
                <strong>お知らせはまだありません</strong>
              </p>
              <p className="muted">{NOTICE_EMPTY[side]}</p>
            </div>
          ) : (
            <ul className="nt-list">
              {feed.items.map((item) => (
                <li key={item.id}>
                  <Link href={noticeHref(side, item)} prefetch={false} className={`nt-item${item.read ? '' : ' is-unread'}`} onClick={() => setOpen(false)}>
                    <span className="nt-text">{noticeText(side, item.kind, item.order.fulfillment)}</span>
                    <span className="nt-meta muted">{noticeMeta(side, item, Date.now(), timeZone)}</span>
                    {item.read ? null : <span className="tag">未読</span>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
