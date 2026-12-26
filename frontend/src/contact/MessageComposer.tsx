'use client';

import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Fulfillment } from '../lib/contract';
import { SKIN } from './skin';
import { charCount, CONTACT_MSG, quickPhrases } from './text';
import type { SendAction, SendResult, Side } from './types';

/** 送信の印（UUID v4）。randomUUID は https か localhost でしか使えないので、乱数から作る */
function newClientId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = Array.from(b, (n) => n.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

type Props = {
  side: Side;
  publicId: string;
  fulfillment: Fulfillment;
  maxLength: number;
  sendAction: SendAction;
  before?: (fill: (text: string) => void) => ReactNode;
  onSent?: () => void;
};

/** 連絡の入力欄。よく使う文は、押すと欄に入るだけ（送るのは「送る」だけ）。書きかけの文は、送れるまで消さない */
export function MessageComposer({ side, publicId, fulfillment, maxLength, sendAction, before, onSent }: Props) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false); // state は次の描画まで変わらないので、同じ瞬間の 2 回目は、ここで止める
  const attempt = useRef<{ body: string; clientId: string } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();
  const quickId = useId();
  const countId = useId();
  const skin = SKIN[side];
  const quick = quickPhrases(side, fulfillment);
  const length = charCount(draft);

  // 書いた分だけ、欄を高くする
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + 2}px`;
  }, [draft]);

  // maxLength 属性は絵文字を 2 文字と数えるので使わず、コードポイントで切る
  const limit = (text: string) => (charCount(text) > maxLength ? [...text].slice(0, maxLength).join('') : text);

  function fill(text: string) {
    setDraft(limit(text));
    input.current?.focus();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (inFlight.current || body === '') return;
    // 届いたか分からない失敗のあとに同じ文を送り直しても、2 件にならないようにする
    if (attempt.current?.body !== body) attempt.current = { body, clientId: newClientId() };
    inFlight.current = true;
    setBusy(true);
    setError(null);
    let result: SendResult;
    try {
      result = await sendAction({ publicId, clientId: attempt.current.clientId, body });
    } catch {
      result = { ok: false, kind: 'error', message: CONTACT_MSG.generic };
    }
    inFlight.current = false;
    setBusy(false);
    if (result.ok) {
      attempt.current = null;
      setDraft('');
      onSent?.();
    } else setError(result.message);
    input.current?.focus(); // 「送る」が押せなくなって、フォーカスが失われるのを防ぐ
  }

  return (
    <form className="th-composer" onSubmit={submit}>
      {before?.(fill)}
      <p className="th-label" id={quickId}>
        よく使う文（押すと、下の欄に入ります）
      </p>
      <ul className="th-quick" aria-labelledby={quickId}>
        {quick.map((text) => (
          <li key={text}>
            <button type="button" className={skin.secondary} disabled={busy} onClick={() => fill(text)}>
              {text}
            </button>
          </li>
        ))}
      </ul>
      <label htmlFor={inputId}>連絡の文</label>
      <textarea
        ref={input}
        id={inputId}
        rows={2}
        value={draft}
        readOnly={busy}
        aria-describedby={countId}
        // 変換の途中で切ると、入力が壊れる。確定したときに切る
        onChange={(e) => setDraft((e.nativeEvent as InputEvent).isComposing ? e.target.value : limit(e.target.value))}
        onCompositionEnd={(e) => setDraft(limit(e.currentTarget.value))}
      />
      {error ? (
        <p className={skin.error} role="alert">
          {error}
        </p>
      ) : null}
      <div className="th-send">
        <p className="muted" id={countId}>
          {length} / {maxLength} 文字<span role="status">{length >= maxLength ? '（これ以上は書けません）' : ''}</span>
        </p>
        <button type="submit" className={skin.primary} disabled={busy || draft.trim() === ''} aria-busy={busy || undefined}>
          送る
        </button>
      </div>
    </form>
  );
}
