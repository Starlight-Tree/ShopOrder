// テスト用の見本（docs/api.md「お知らせと連絡（P5）」の形）。アプリ本体からは使わない。
import type { ContactThread, NoticeFeed, NoticeItem, ThreadMessage } from './types';

export const notice = (over: Partial<Omit<NoticeItem, 'order'>> & { order?: Partial<NoticeItem['order']> } = {}): NoticeItem => {
  const { order, ...rest } = over;
  return { id: 91, kind: 'message_store', at: '2026-12-26T05:49:00Z', read: false, order: { public_id: 'K7M2Q9XD', pickup_no: 14, fulfillment: 'delivery', ...order }, ...rest };
};

export const feed = (over: Partial<NoticeFeed> = {}): NoticeFeed => ({ unread: 1, items: [notice()], unread_messages: [{ public_id: 'K7M2Q9XD', count: 1 }], ...over });

export const message = (over: Partial<ThreadMessage> = {}): ThreadMessage => ({
  type: 'message', id: 5, from: 'customer', mine: false, name: null, body: '少し早めに届けてもらえますか', at: '2026-12-26T05:47:00Z', ...over,
});

/** 送れる連絡（宅配。配達員が決まったところ） */
export const thread = (over: Partial<ContactThread> = {}): ContactThread => ({
  items: [{ type: 'event', status: 'placed', at: '2026-12-26T05:08:00Z' }, { type: 'event', status: 'assigned', at: '2026-12-26T05:45:00Z' }, message()],
  can_send: true, blocked: null, visible_until: null, max_length: 200, ...over,
});

/** 終わった注文の連絡（連絡は 1 件も無い） */
export const closedThread = (over: Partial<ContactThread> = {}): ContactThread => thread({ items: [], can_send: false, blocked: 'closed', visible_until: '2027-01-25T06:16:00Z', ...over });
