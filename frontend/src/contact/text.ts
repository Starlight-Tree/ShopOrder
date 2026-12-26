// お知らせと連絡の、画面の文。API は種類（kind・status・code）だけを返すので、文はすべてここで決める。
// お知らせには、注文の番号と状態だけを出す（住所・品名・連絡の本文は出さない）。
import type { ApiErrorBody, Fulfillment } from '../lib/contract';
import { pickupNoLabel } from '../lib/shop/delivery-labels';
import { formatClock, formatDateTime, localDate } from '../lib/shop/format';
import type { FailureKind } from '../lib/staff/types';
import type { ContactThread, NoticeItem, Side, ThreadMessage } from './types';

/** 連絡の文字数の上限（API と同じ。コードポイントで数える） */
export const MAX_MESSAGE_CHARS = 200;

export const charCount = (text: string): number => [...text].length;

// ---- お知らせ ----

type Text = string | Record<Fulfillment, string>;

const CUSTOMER_STATUS: Record<string, Text> = {
  accepted: 'お店が注文を受け付けました',
  preparing: '調理を始めました',
  ready: { pickup: '受け取れます。お店のカウンターへどうぞ', delivery: '品ができました' },
  picked_up: '配達員が品を受け取りました',
  delivering: '配達中です',
  delivered: 'お届けしました',
  completed: 'お受け取りありがとうございました',
  cancelled: '注文は取消されました',
};

const STORE_STATUS: Record<string, Text> = {
  picked_up: '配達員が集荷しました',
  delivering: '配達中です',
  delivered: 'お届けが済みました',
};

export const NOTICE_TEXT: Record<Side, Record<string, Text>> = {
  customer: {
    ...CUSTOMER_STATUS,
    delivery_absent: 'ご不在のため、お届けできませんでした',
    delivery_failed: 'お届けできませんでした',
    redelivery: 'もう一度お届けします',
    message_store: 'お店から連絡が届きました',
    message_courier: '配達員から連絡が届きました',
  },
  store: {
    ...STORE_STATUS,
    cancelled: 'お客さまが注文を取消しました',
    delivery_absent: 'ご不在で、お届けできませんでした',
    delivery_failed: 'お届けできませんでした',
    message_customer: 'お客さまから連絡が届きました',
    message_courier: '配達員から連絡が届きました',
  },
  courier: {
    assigned: '配達が割り当てられました',
    cancelled: '注文が取消されました',
    message_customer: 'お客さまから連絡が届きました',
    message_store: '店から連絡が届きました',
  },
};

const pick = (text: Text | undefined, fulfillment: Fulfillment): string | null => (text === undefined ? null : typeof text === 'string' ? text : text[fulfillment]);

/** 知らない種類でも、未読の数と一覧が食い違わないように、固定の文で出す */
export function noticeText(side: Side, kind: string, fulfillment: Fulfillment): string {
  return pick(NOTICE_TEXT[side][kind], fulfillment) ?? '注文に動きがありました';
}

/** 「受付番号 14・今日 15:06」「受け取り番号 8・12/25 08:47」 */
export function noticeMeta(side: Side, item: Pick<NoticeItem, 'at' | 'order'>, now: number, timeZone: string): string {
  const label = side === 'customer' ? pickupNoLabel(item.order.fulfillment) : '受け取り番号';
  const today = localDate(item.at, timeZone) === localDate(new Date(now).toISOString(), timeZone);
  return `${label} ${item.order.pickup_no}・${today ? `今日 ${formatClock(item.at, timeZone)}` : formatDateTime(item.at, timeZone)}`;
}

/** お知らせを押したときに開く画面。連絡のお知らせは、連絡の所まで進める */
export function noticeHref(side: Side, item: Pick<NoticeItem, 'kind' | 'order'>): string {
  const id = encodeURIComponent(item.order.public_id);
  const message = item.kind.startsWith('message_');
  if (side === 'store') return `/staff/orders/${id}`;
  if (side === 'courier') return message ? `/staff/courier?contact=${id}` : '/staff/courier';
  return message ? `/orders/${id}#${CONTACT_ID}` : `/orders/${id}`;
}

export const NOTICE_EMPTY: Record<Side, string> = {
  customer: '注文すると、進み具合がここに届きます。',
  store: 'お客さまや配達員に動きがあると、ここに届きます。',
  courier: '担当の配達に動きがあると、ここに届きます。',
};

// ---- 連絡 ----

/** 顧客の注文の画面の、連絡の欄の id（リンクの行き先） */
export const CONTACT_ID = 'contact';

const CUSTOMER_EVENT: Record<string, Text> = {
  ...CUSTOMER_STATUS,
  placed: '注文を確定しました',
  paid: 'お支払いを確認しました',
  assigned: '配達員が決まりました',
  delivery_failed: 'お届けできませんでした',
};
const STAFF_EVENT: Record<string, Text> = {
  ...STORE_STATUS,
  placed: '注文が入りました',
  paid: 'お支払いが済みました',
  accepted: '注文を受け付けました',
  preparing: '調理を始めました',
  ready: '品ができました',
  assigned: '配達員が決まりました',
  completed: 'お渡しが済みました',
  cancelled: '注文が取消されました',
  delivery_failed: 'お届けできませんでした',
};

/** 時系列に出す状態の文。知らない状態は null（出さない） */
export function eventText(side: Side, status: string, fulfillment: Fulfillment): string | null {
  return pick((side === 'customer' ? CUSTOMER_EVENT : STAFF_EVENT)[status], fulfillment);
}

/** 連絡を書いた人 */
export function senderText(side: Side, message: Pick<ThreadMessage, 'from' | 'mine' | 'name'>): string {
  const { from, mine, name } = message;
  if (from === 'store' && side !== 'customer') return mine ? `${name ?? '店'}（自分の店）` : (name ?? '店');
  if (mine) return 'あなた';
  if (from === 'customer') return 'お客さま';
  const label = from === 'store' ? 'お店' : '配達員';
  return name ? `${label}（${name}）` : label;
}

export type ThreadIntro = { title: string; note: string };

/** 連絡の欄の見出しと、だれに届くか。storeName は配達員の画面だけで使う */
export function threadIntro(side: Side, fulfillment: Fulfillment, storeName = '店'): ThreadIntro {
  if (side === 'courier') return { title: 'お客さま・店との連絡', note: `お客さまと、${storeName}に届きます。止まってから操作してください。` };
  const delivery = fulfillment === 'delivery';
  if (side === 'store') {
    return delivery ? { title: 'お客さま・配達員との連絡', note: 'お客さまと、担当の配達員に届きます。' } : { title: 'お客さまとの連絡', note: 'お客さまに届きます。' };
  }
  return delivery
    ? { title: 'お店・配達員との連絡', note: 'お店と、担当の配達員に届きます。暗証コードは書かず、受け取るときに伝えてください。' }
    : { title: 'お店との連絡', note: 'お店に届きます。' };
}

type Phrase = { text: string; deliveryOnly?: boolean };

const QUICK: Record<Side, Phrase[]> = {
  customer: [{ text: 'いまどのあたりですか', deliveryOnly: true }, { text: '着いたら、連絡をください', deliveryOnly: true }, { text: '少し遅れても大丈夫です' }],
  store: [{ text: '確認して、ご連絡します' }, { text: 'いま作っています。少しお待ちください' }, { text: '配達員に伝えました', deliveryOnly: true }],
  courier: [{ text: 'あと 10 分ほどで着きます' }, { text: '着きました。お願いします' }, { text: '入口が分かりません' }, { text: '少し遅れます' }],
};

/** よく使う文。店頭の注文には、配達の文を出さない */
export const quickPhrases = (side: Side, fulfillment: Fulfillment): string[] =>
  QUICK[side].filter((p) => fulfillment === 'delivery' || !p.deliveryOnly).map((p) => p.text);

/** 送れない注文の文。detail は、これまでの連絡をいつまで見られるか（連絡が 1 件も無ければ null） */
export function closedText(thread: Pick<ContactThread, 'blocked' | 'items' | 'visible_until'>, fulfillment: Fulfillment, timeZone: string): { title: string; detail: string | null } {
  if (thread.blocked === 'unpaid') return { title: 'お支払いが済むと、連絡を送れます', detail: null };
  const cancelled = thread.items.some((i) => i.type === 'event' && i.status === 'cancelled');
  const reason = cancelled ? '注文が取消されたので' : fulfillment === 'delivery' ? 'お届けが済んだので' : 'お渡しが済んだので';
  const until = thread.items.some((i) => i.type === 'message') && thread.visible_until ? formatDateTime(thread.visible_until, timeZone).split(' ')[0] : '';
  return { title: `${reason}、連絡は送れません`, detail: until ? `これまでの連絡は、${until} まで見られます。` : null };
}

// ---- 失敗の文 ----

export const CONTACT_MSG = {
  invalid: '送れない文字が入っているか、文が長すぎます。直してから、もう一度送ってください。',
  closed: 'この注文には、もう連絡を送れません。',
  tooMany: '続けて送りすぎました。1 分ほど待ってから、もう一度送ってください。',
  gone: 'この注文の連絡は、見られなくなりました。',
  forbidden: 'この操作をする権限がありません。',
  unreachable: 'サーバーに接続できませんでした。しばらくしてから、もう一度お試しください。',
  generic: 'うまくいきませんでした。しばらくしてから、もう一度お試しください。',
} as const;

/** API の失敗 → 画面の文。API の message は出さない */
export function contactFailure(res: { status: number; error: ApiErrorBody }): { ok: false; kind: FailureKind; message: string } {
  const { status, error } = res;
  const fail = (kind: FailureKind, message: string) => ({ ok: false as const, kind, message });
  if (status === 0) return fail('unreachable', CONTACT_MSG.unreachable);
  if (status === 401) return fail('unauthorized', CONTACT_MSG.generic);
  if (status === 403) return fail('forbidden', CONTACT_MSG.forbidden);
  if (status === 404) return fail('not_found', CONTACT_MSG.gone);
  if (error.code === 'thread_closed') return fail('conflict', CONTACT_MSG.closed);
  if (error.code === 'too_many_messages') return fail('invalid', CONTACT_MSG.tooMany);
  if (status === 422) return fail('invalid', CONTACT_MSG.invalid);
  return fail('error', CONTACT_MSG.generic);
}
