'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionForm } from '../components/shop/ActionForm';
import { SubmitButton } from '../components/shop/SubmitButton';
import { FULFILLMENT_LABEL } from '../lib/shop/delivery-labels';
import type { FormAction } from '../lib/shop/types';
import { ChatCardView, type CardContext } from './ChatCards';
import { Composer } from './Composer';
import { currentFulfillment, currentProposalId, historyMessages } from './convert';
import { chatErrorText, isThreadOver } from './errors';
import type { ChatEntry, ChatThread } from './types';
import { useShopChat } from './useShopChat';

type Props = {
  thread: ChatThread;
  confirmAction: FormAction;
  newChatAction: FormAction;
  /** 日時を出す時間帯。ブラウザーでは設定を読めないので、サーバーから渡す */
  timeZone: string;
};

/** 相談の画面（1 つの会話）。発言・カード・入力欄と、店の欄 */
export function ChatRoom({ thread, confirmAction, newChatAction, timeZone }: Props) {
  const router = useRouter();
  const [initial] = useState(() => historyMessages(thread));
  // 応答が終わったら、ヘッダーのカートの点数を新しくする
  const onTurnEnd = useCallback(() => router.refresh(), [router]);
  const chat = useShopChat(thread.id, initial, onTurnEnd);
  const fulfillment = currentFulfillment(chat.entries);
  const over = chat.full || isThreadOver(chat.error?.code ?? null);

  // 新しい発言・返事待ち・失敗を、画面の下に見せる
  const endRef = useRef<HTMLDivElement>(null);
  const scrollKey = `${chat.entries.length}:${chat.entries.at(-1)?.cards.length ?? 0}:${chat.pending}:${chat.error !== null}`;
  useEffect(() => {
    if (chat.entries.length > 0) endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [scrollKey, chat.entries.length]);

  const ctx: CardContext = {
    onSend: (text) => void chat.send(text),
    sendDisabled: chat.pending || over,
    currentProposalId: currentProposalId(chat.entries),
    placedOrders: thread.placed_orders ?? [],
    confirmAction,
    timeZone,
  };

  const newChat = (label: string) => (
    <ActionForm action={newChatAction}>
      <SubmitButton kind="secondary">{label}</SubmitButton>
    </ActionForm>
  );

  return (
    <div className="shop-chat">
      <aside className="shop-panel shop-chat-side" aria-label="この会話の店">
        <p className="shop-chat-store">
          <strong className="shop-summary-value">{thread.store.name}</strong>
          {fulfillment ? <span className="muted">{FULFILLMENT_LABEL[fulfillment]}</span> : null}
        </p>
        {over ? null : newChat('新しい会話')}
        <p className="muted shop-chat-side-note">店を変えるときは、新しい会話を始めてください。</p>
      </aside>
      <div className="shop-chat-main">
        <div className="shop-chat-log" role="log" aria-label="会話" aria-live="polite">
          {chat.entries.length === 0 && !chat.pending ? (
            <p className="muted">品名・サイズ・温度・数を書いて送ってください。例: 「オアシスブレンドのMをホットで2つ」</p>
          ) : null}
          {chat.entries.map((entry) => (
            <Message key={entry.id} entry={entry} ctx={ctx} />
          ))}
          {chat.waiting ? (
            <div className="shop-chat-wait" role="status">
              <span className="shop-chat-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span>返事を書いています…</span>
            </div>
          ) : null}
          {over ? (
            <div className="shop-warn shop-chat-failed" role="alert">
              <p>{chatErrorText(chat.error && isThreadOver(chat.error.code) ? chat.error.code : 'chat_thread_full')}</p>
              {newChat('新しい会話')}
            </div>
          ) : chat.error ? (
            <div className="shop-msg shop-msg-error shop-chat-failed" role="alert">
              <p>{chatErrorText(chat.error.code)}</p>
              <button type="button" className="shop-btn shop-btn-secondary" onClick={chat.retry}>
                もう一度送る
              </button>
            </div>
          ) : null}
        </div>
        <Composer pending={chat.pending} disabled={over} onSend={chat.send} onStop={chat.stop} />
        <div ref={endRef} />
      </div>
    </div>
  );
}

function Message({ entry, ctx }: { entry: ChatEntry; ctx: CardContext }) {
  if (entry.role === 'user') {
    return (
      <article className="shop-chat-msg shop-chat-user">
        <span className="shop-sr-only">あなた: </span>
        <p>{entry.text}</p>
      </article>
    );
  }
  return (
    <article className="shop-chat-msg">
      <p className="shop-chat-who">AI 店員</p>
      <p>{entry.text}</p>
      {entry.cards.map((card, i) => (
        <ChatCardView key={i} card={card} ctx={ctx} />
      ))}
    </article>
  );
}
