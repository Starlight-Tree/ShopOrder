'use client';

import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MAX_CONTENT_CHARS } from './errors';

/** 文字数は、上限に近づいてから見せる */
const COUNTER_FROM = MAX_CONTENT_CHARS * 0.8;

/** 入力欄（画面の下に付いてくる）。Enter で送信、Shift + Enter で改行 */
export function Composer({ pending, disabled, onSend, onStop }: { pending: boolean; disabled: boolean; onSend: (text: string) => boolean; onStop: () => void }) {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const showCount = draft.length >= COUNTER_FROM;

  // 入力に合わせて高さを伸ばす（上限は CSS の max-height）。「停止」が出入りすると幅が変わるので、そのときも測り直す
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    if (input.scrollHeight > 0) input.style.height = `${input.scrollHeight + 2}px`;
  }, [draft, pending]);

  const submit = () => {
    if (pending || disabled || !onSend(draft)) return;
    setDraft('');
    inputRef.current?.focus(); // 送信ボタンが無効になって、フォーカスが失われるのを防ぐ
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    // 変換を確定する Enter は送信しない（Safari は確定のあとに keyCode 229 で届く）
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submit();
  };

  return (
    <form className="shop-chat-composer" onSubmit={onSubmit}>
      <div className="shop-chat-field">
        <label className="shop-sr-only" htmlFor="chat-message">
          メッセージ
        </label>
        <textarea
          ref={inputRef}
          id="chat-message"
          rows={1}
          maxLength={MAX_CONTENT_CHARS}
          placeholder="例: カフェラテのMをホットで2つ"
          value={draft}
          disabled={disabled}
          aria-describedby={showCount ? 'chat-count' : undefined}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {pending ? (
          <button type="button" className="shop-btn shop-btn-secondary" onClick={onStop}>
            停止
          </button>
        ) : null}
        <button type="submit" className="shop-btn shop-btn-primary" disabled={pending || disabled || draft.trim() === ''}>
          送信
        </button>
      </div>
      {showCount ? (
        <p id="chat-count" className="muted shop-chat-count">
          {draft.length} / {MAX_CONTENT_CHARS}
        </p>
      ) : null}
    </form>
  );
}
