// 画面のサーバー側から、お知らせと連絡の API を呼ぶ関数（顧客・店・配達員で共通）。ブラウザーは API を直接呼ばない。
// 画面から届く値（注文番号・UUID・本文）は信用せず、形を確かめてから API へ送る。連絡の本文は個人情報なので、ログ・エラー文・URL に入れない。
// 応答は、画面が使う項目だけを写す（そのままブラウザーへ渡る props になるため）。
import { isValidPublicId } from '../lib/public-id';
import { apiRequest } from '../lib/server-api';
import { toLoaded, type Loaded } from '../lib/staff/loaders';
import { isUuid } from '../lib/uuid';
import { charCount, contactFailure, CONTACT_MSG, MAX_MESSAGE_CHARS } from './text';
import type { AssistResult, ContactThread, NoticeFeed, NoticeItem, ReadInput, SendInput, SendResult, Side } from './types';

/** だれとして呼ぶか。顧客は開発用ログイン名、店と配達員はスタッフのトークン */
export type Caller = { side: 'customer'; devUser?: string } | { side: 'store' | 'courier'; staffToken: string };

const auth = (caller: Caller) => (caller.side === 'customer' ? { devUser: caller.devUser } : { staffToken: caller.staffToken });

const NOTICES: Record<Side, string> = { customer: '/api/notifications', store: '/api/staff/notifications', courier: '/api/courier/notifications' };
const ORDERS: Record<Side, string> = { customer: '/api/orders', store: '/api/staff/orders', courier: '/api/courier/deliveries' };

const messagesPath = (side: Side, publicId: string) => `${ORDERS[side]}/${publicId}/messages`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isSide = (v: unknown): v is Side => v === 'customer' || v === 'store' || v === 'courier';

// ---- お知らせ ----

function toNotice(v: unknown): NoticeItem[] {
  if (!isObject(v) || typeof v.id !== 'number' || typeof v.kind !== 'string' || typeof v.at !== 'string' || !isObject(v.order)) return [];
  const { public_id: publicId, pickup_no: pickupNo, fulfillment } = v.order;
  if (!isValidPublicId(publicId) || typeof pickupNo !== 'number') return [];
  return [
    { id: v.id, kind: v.kind, at: v.at, read: v.read === true, order: { public_id: publicId, pickup_no: pickupNo, fulfillment: fulfillment === 'delivery' ? 'delivery' : 'pickup' } },
  ];
}

/** 自分宛てのお知らせ。読めなければ null（お知らせだけを諦めて、画面のほかの部分は出す） */
export async function loadNotices(caller: Caller): Promise<NoticeFeed | null> {
  const res = await apiRequest<unknown>(NOTICES[caller.side], auth(caller));
  if (!res.ok || !isObject(res.data) || typeof res.data.unread !== 'number' || !Array.isArray(res.data.items)) return null;
  const { unread, items, unread_messages: unreadMessages } = res.data;
  return {
    unread,
    items: items.flatMap(toNotice),
    unread_messages: (Array.isArray(unreadMessages) ? unreadMessages : []).flatMap((m: unknown) =>
      isObject(m) && typeof m.public_id === 'string' && typeof m.count === 'number' ? [{ public_id: m.public_id, count: m.count }] : [],
    ),
  };
}

export async function performRead(caller: Caller, input: ReadInput): Promise<{ unread: number } | null> {
  const { upToId, publicId } = input ?? {};
  if (!Number.isSafeInteger(upToId) || upToId < 1 || (publicId !== undefined && !isValidPublicId(publicId))) return null;
  const res = await apiRequest<{ unread?: unknown }>(`${NOTICES[caller.side]}/read`, {
    method: 'POST',
    body: { up_to_id: upToId, ...(publicId === undefined ? {} : { public_id: publicId }) },
    ...auth(caller),
  });
  return res.ok && typeof res.data?.unread === 'number' ? { unread: res.data.unread } : null;
}

// ---- 連絡 ----

function toThreadItem(v: unknown): ContactThread['items'] {
  if (!isObject(v) || typeof v.at !== 'string') return [];
  if (v.type === 'event') return typeof v.status === 'string' ? [{ type: 'event', status: v.status, at: v.at }] : [];
  if (v.type !== 'message' || typeof v.id !== 'number' || !isSide(v.from) || typeof v.body !== 'string') return [];
  return [{ type: 'message', id: v.id, from: v.from, mine: v.mine === true, name: typeof v.name === 'string' ? v.name : null, body: v.body, at: v.at }];
}

function toThread(v: unknown): ContactThread | null {
  if (!isObject(v) || !Array.isArray(v.items)) return null;
  return {
    items: v.items.flatMap(toThreadItem),
    can_send: v.can_send === true,
    blocked: v.blocked === 'unpaid' || v.blocked === 'closed' ? v.blocked : null,
    visible_until: typeof v.visible_until === 'string' ? v.visible_until : null,
    max_length: typeof v.max_length === 'number' ? v.max_length : MAX_MESSAGE_CHARS,
  };
}

/** 注文の連絡。missing = 他人・他店・担当外・無い注文（どれも同じ 404）。publicId は、呼ぶ側が形を確かめておく */
export async function loadThread(caller: Caller, publicId: string): Promise<Loaded<ContactThread> | { state: 'missing' }> {
  const res = await apiRequest<unknown>(messagesPath(caller.side, publicId), auth(caller));
  if (!res.ok) return res.status === 404 ? { state: 'missing' } : toLoaded(res);
  const thread = toThread(res.data);
  return thread ? { state: 'ok', data: thread } : { state: 'error', unreachable: false };
}

const invalid = { ok: false, kind: 'invalid', message: CONTACT_MSG.invalid } as const;

/** 改行のほかの制御文字（API は 422 にする） */
const CONTROL_CHARS = /[^\P{Cc}\n]/u;

export async function performSend(caller: Caller, input: SendInput): Promise<SendResult> {
  const { publicId, clientId, body } = input ?? {};
  if (!isValidPublicId(publicId) || !isUuid(clientId) || typeof body !== 'string') return invalid;
  const text = body.trim();
  if (text === '' || charCount(text) > MAX_MESSAGE_CHARS || CONTROL_CHARS.test(text)) return invalid;
  const res = await apiRequest<unknown>(messagesPath(caller.side, publicId), { method: 'POST', body: { client_id: clientId, body: text }, ...auth(caller) });
  return res.ok ? { ok: true } : contactFailure(res);
}

/** AI の要約と返信案（店だけ）。作るだけで、保存も送信もしない */
export async function performAssist(staffToken: string, publicId: string): Promise<AssistResult> {
  if (!isValidPublicId(publicId)) return invalid;
  const res = await apiRequest<{ summary?: unknown; draft?: unknown }>(`${messagesPath('store', publicId)}/assist`, { method: 'POST', staffToken });
  if (!res.ok) return contactFailure(res);
  const { summary, draft } = res.data ?? {};
  return {
    ok: true,
    assist: { summary: Array.isArray(summary) ? summary.filter((s) => typeof s === 'string') : [], draft: typeof draft === 'string' && draft !== '' ? draft : null },
  };
}
