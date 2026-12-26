'use client';

import { useRef, useState, type ReactNode } from 'react';
import type { Fulfillment } from '../lib/contract';
import { formatClock, formatDateTime, localDate } from '../lib/shop/format';
import { MessageComposer } from './MessageComposer';
import { useReadOnView } from './NoticeProvider';
import { SKIN } from './skin';
import { closedText, eventText, senderText } from './text';
import type { ContactThread, SendAction, Side } from './types';

type Props = {
  side: Side;
  publicId: string;
  fulfillment: Fulfillment;
  /** null = 読めなかった（前に読めた連絡があれば、それを出し続ける） */
  thread: ContactThread | null;
  /** 日時を出す時間帯。ブラウザーでは設定を読めないので、サーバーから渡す */
  timeZone: string;
  sendAction: SendAction;
  /** 最初に出す件数（新しい方から）。省略は全部 */
  latest?: number;
  /** よく使う文の上に出す物（AI の返信案）。fill は、入力欄に文を入れる */
  before?: (fill: (text: string) => void) => ReactNode;
  onSent?: () => void;
};

/** 注文 1 件の連絡: 状態と連絡の時系列と、入力欄。顧客・店・配達員で同じ */
export function Thread({ side, publicId, fulfillment, thread: received, timeZone, sendAction, latest, before, onSent }: Props) {
  useReadOnView(publicId);
  // 最後に読めた連絡。5 秒ごとの更新が 1 回失敗しても、時系列と書きかけの文を残す。同じ値を入れ直すだけなので、描画の中で書いてよい
  const last = useRef(received);
  if (received) last.current = received;
  const thread = received ?? last.current;

  if (!thread) {
    return (
      <div className="th-closed">
        <p>
          <strong>連絡を読み込めませんでした</strong>
        </p>
        <p className="muted">しばらくしてから、もう一度開いてください。</p>
      </div>
    );
  }
  const closed = thread.can_send ? null : closedText(thread, fulfillment, timeZone);
  return (
    <>
      <ThreadLog side={side} fulfillment={fulfillment} items={thread.items} timeZone={timeZone} latest={latest} />
      {closed ? (
        <div className="th-closed">
          <p>
            <strong>{closed.title}</strong>
          </p>
          {closed.detail ? <p className="muted">{closed.detail}</p> : null}
        </div>
      ) : (
        <MessageComposer side={side} publicId={publicId} fulfillment={fulfillment} maxLength={thread.max_length} sendAction={sendAction} before={before} onSent={onSent} />
      )}
    </>
  );
}

function ThreadLog({ side, fulfillment, items, timeZone, latest }: { side: Side; fulfillment: Fulfillment; items: ContactThread['items']; timeZone: string; latest?: number }) {
  const [showAll, setShowAll] = useState(false);
  const rows = items.flatMap((item) => {
    const text = item.type === 'event' ? eventText(side, item.status, fulfillment) : item.body;
    return text === null ? [] : [{ item, text, day: localDate(item.at, timeZone) }];
  });
  // 日をまたぐ注文（明日の枠の宅配など）では、日が変わる所に日付も出す
  const manyDays = new Set(rows.map((r) => r.day)).size > 1;
  const cut = latest !== undefined && !showAll ? Math.max(0, rows.length - latest) : 0;
  return (
    <>
      {cut > 0 ? (
        <button type="button" className={`${SKIN[side].secondary} th-older`} onClick={() => setShowAll(true)}>
          前の {cut} 件を見る
        </button>
      ) : null}
      <ol className="th-log" aria-label="状態と連絡（古い順）">
        {rows.slice(cut).map(({ item, text, day }, i, shown) => {
          const time = <time dateTime={item.at}>{manyDays && day !== shown[i - 1]?.day ? formatDateTime(item.at, timeZone) : formatClock(item.at, timeZone)}</time>;
          return item.type === 'event' ? (
            <li key={`event-${item.status}-${item.at}`} className="th-event">
              {time}
              <span>{text}</span>
            </li>
          ) : (
            <li key={`message-${item.id}`} className={`th-msg${item.mine ? ' th-mine' : ''}`}>
              {time}
              <div>
                <p className="th-who">{senderText(side, item)}</p>
                <p className="th-body">{text}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
