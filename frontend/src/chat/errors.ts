// チャットの失敗の文。API の message は出さず、code から固定の文を選ぶ。

/** 1 スレッドの発言の上限・1 発言の文字数（backend/chat_config.go と同じ） */
export const MAX_THREAD_MESSAGES = 60;
export const MAX_CONTENT_CHARS = 500;

const GENERIC = '申し訳ありません。うまく処理できませんでした。しばらくしてから、もう一度お試しください。';

const TEXT: Record<string, string> = {
  chat_busy: '前のお返事を準備しています。少し待ってから、もう一度お試しください。',
  chat_thread_full: 'この会話は、発言の上限に達しました。新しい会話を始めてください。',
  chat_rate_limited: '今日ご利用いただける回数の上限に達しました。明日、もう一度お試しください。',
  not_found: 'この会話は見られなくなりました。新しい会話を始めてください。',
  store_not_found: '店が見つかりません。別の店を選んでください。',
  unreachable: 'サーバーに接続できませんでした。しばらくしてから、もう一度お試しください。',
};

export const chatErrorText = (code: string | null) => (code && TEXT[code]) || GENERIC;

/** 同じ会話では、もう送れない失敗か（「新しい会話」を案内する） */
export const isThreadOver = (code: string | null) => code === 'chat_thread_full' || code === 'not_found';

/** 送信が HTTP で断られた（応答が始まる前）。文面は持たず、code だけ */
export class ChatSendError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ChatSendError';
  }
}
