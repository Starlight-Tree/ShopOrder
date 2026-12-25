'use client';

import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { useCallback, useMemo, useRef } from 'react';
import { lastUserText, toEntries } from './convert';
import { ChatSendError, MAX_CONTENT_CHARS, MAX_THREAD_MESSAGES } from './errors';
import type { ChatEntry, ChatUIMessage } from './types';

export type ShopChat = {
  entries: ChatEntry[];
  /** 送ってから、応答が最後まで届く（または失敗・停止する）まで */
  pending: boolean;
  /** pending のうち、応答の文もカードもまだ届いていない間 */
  waiting: boolean;
  /** 直近の送信の失敗。code が null は、応答の途中の失敗 */
  error: { code: string | null } | null;
  /** 発言の上限に達した */
  full: boolean;
  /** 受け付けたら true。応答中・空・長すぎるときは何もしない */
  send: (text: string) => boolean;
  /** 直近の発言を、吹き出しを増やさずに送り直す */
  retry: () => void;
  stop: () => void;
};

/** 送信が HTTP で断られたら、code つきの例外にする（応答の本文は画面に出さない） */
const chatFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
  throw new ChatSendError(typeof body?.code === 'string' ? body.code : 'unknown');
};

export function useShopChat(threadId: string, initial: ChatUIMessage[], onTurnEnd: () => void): ShopChat {
  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChatUIMessage>({
        api: '/api/chat',
        fetch: chatFetch,
        // 履歴はサーバーが持つので、最後の発言だけを送る
        prepareSendMessagesRequest: ({ messages }) => ({ body: { thread_id: threadId, content: lastUserText(messages) } }),
      }),
    [threadId],
  );
  const chat = useChat<ChatUIMessage>({ id: threadId, messages: initial, transport, onFinish: onTurnEnd });
  const pending = chat.status === 'submitted' || chat.status === 'streaming';
  // state は次の描画まで古いままなので、同じ描画のうちの二重送信は ref で止める
  const sending = useRef(false);

  const run = useCallback((job: () => Promise<void>) => {
    if (sending.current) return false;
    sending.current = true;
    void job()
      .catch(() => undefined) // 失敗は chat.error に入る
      .finally(() => {
        sending.current = false;
      });
    return true;
  }, []);

  const entries = useMemo(() => toEntries(chat.messages), [chat.messages]);
  const error = chat.error ? { code: chat.error instanceof ChatSendError ? chat.error.code : null } : null;
  const { sendMessage, regenerate } = chat;

  return {
    entries,
    pending,
    waiting: pending && entries.at(-1)?.role !== 'assistant',
    error,
    full: error?.code === 'chat_thread_full' || entries.filter((e) => e.role === 'user').length >= MAX_THREAD_MESSAGES,
    send: (raw) => {
      const text = raw.trim();
      if (!text || [...text].length > MAX_CONTENT_CHARS) return false;
      return run(() => sendMessage({ text }));
    },
    retry: () => void run(() => regenerate()),
    stop: () => void chat.stop(),
  };
}
