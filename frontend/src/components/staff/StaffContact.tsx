'use client';
import { useState, type ReactNode } from 'react';
import { CONTACT_MSG, threadIntro } from '../../contact/text';
import { Thread } from '../../contact/Thread';
import type { Assist, AssistAction, AssistResult, ContactThread, SendAction } from '../../contact/types';
import type { Fulfillment } from '../../lib/contract';
import { useAutoRefresh } from './useAutoRefresh';

type Props = {
  publicId: string;
  fulfillment: Fulfillment;
  thread: ContactThread | null;
  timeZone: string;
  sendAction: SendAction;
  assistAction: AssistAction;
  /** 右の欄の上に出す、注文のカード */
  children: ReactNode;
};

const AiTitle = ({ children }: { children: ReactNode }) => (
  <>
    {children}
    <span className="tag">模擬</span>
  </>
);

/** 店の連絡の画面: 左に時系列と入力欄、右に注文と「AI の要約」。5 秒ごとに、サーバーの描画を取り直す。AI は下書きまでで、送るのは人 */
export function StaffContact({ publicId, fulfillment, thread, timeZone, sendAction, assistAction, children }: Props) {
  useAutoRefresh();
  const [assist, setAssist] = useState<Assist | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { title, note } = threadIntro('store', fulfillment);

  async function ask() {
    setBusy(true);
    setError(null);
    let result: AssistResult;
    try {
      result = await assistAction(publicId);
    } catch {
      result = { ok: false, kind: 'error', message: CONTACT_MSG.generic };
    }
    setBusy(false);
    if (result.ok) setAssist(result.assist);
    else setError(result.message);
  }

  return (
    <div className="th-page">
      <div className="th-side">
        {children}
        {/* 終わった注文には返事を送れないので、下書きも作らない */}
        {thread?.can_send ? (
          <section className="st-op" aria-labelledby="ai-title">
            <h2 className="th-ai-title" id="ai-title">
              <AiTitle>AI の要約</AiTitle>
            </h2>
            <div role="status">{assist ? <Summary assist={assist} /> : <p className="muted">この注文の連絡を AI が読み、要点と返事の下書きを作ります。</p>}</div>
            <button type="button" className="st-btn st-btn-secondary st-btn-block" disabled={busy} aria-busy={busy || undefined} onClick={() => void ask()}>
              {assist ? '作り直す' : '要約と返信案を作る'}
            </button>
            {error ? (
              <p className="st-field-error" role="alert">
                {error}
              </p>
            ) : null}
          </section>
        ) : null}
      </div>
      <section className="th-main" aria-labelledby="contact-title">
        <h2 id="contact-title">{title}</h2>
        {thread?.can_send ? <p className="muted">{note}</p> : null}
        <Thread
          side="store"
          publicId={publicId}
          fulfillment={fulfillment}
          thread={thread}
          timeZone={timeZone}
          sendAction={sendAction}
          before={(fill) => (assist?.draft ? <Draft text={assist.draft} onUse={fill} /> : null)}
          onSent={() => setAssist((now) => now && { ...now, draft: null })} // 返事を送ったら、その下書きは片付ける
        />
      </section>
    </div>
  );
}

function Summary({ assist }: { assist: Assist }) {
  if (assist.summary.length === 0) return <p className="muted">まだ連絡がありません。</p>;
  return (
    <>
      <ul className="th-summary">
        {assist.summary.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
      {assist.draft === null ? <p className="muted">いま返事を待っている連絡はないので、返信案はありません。</p> : null}
    </>
  );
}

function Draft({ text, onUse }: { text: string; onUse: (text: string) => void }) {
  return (
    <div className="th-draft">
      <p className="th-ai-title">
        <AiTitle>
          <strong>AI の返信案</strong>
        </AiTitle>
      </p>
      <p>{text}</p>
      <button type="button" className="st-btn st-btn-secondary" onClick={() => onUse(text)}>
        下の欄に入れる
      </button>
      <p className="muted">AI は送りません。読んで直してから、「送る」を押してください。</p>
    </div>
  );
}
