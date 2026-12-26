// お知らせと連絡（docs/api.md「お知らせと連絡（P5）」）の形。顧客・店・配達員で同じ。
import type { Fulfillment } from '../lib/contract';
import type { FailureKind } from '../lib/staff/types';

/** 見ている側（連絡では、書いた側） */
export type Side = 'customer' | 'store' | 'courier';

export type NoticeItem = {
  id: number;
  kind: string;
  at: string;
  read: boolean;
  order: { public_id: string; pickup_no: number; fulfillment: Fulfillment };
};

/** items は新しい順に 30 件まで。unread は、それより前も含む未読の数。unread_messages は、連絡の未読がある注文だけ */
export type NoticeFeed = { unread: number; items: NoticeItem[]; unread_messages: { public_id: string; count: number }[] };

export type ThreadEvent = { type: 'event'; status: string; at: string };
/** name は、店なら店の名前、配達員なら配達員の名前、顧客は null */
export type ThreadMessage = { type: 'message'; id: number; from: Side; mine: boolean; name: string | null; body: string; at: string };

/** 注文 1 件の連絡。items は、状態と連絡を時刻の順に 1 本で並べたもの */
export type ContactThread = {
  items: (ThreadEvent | ThreadMessage)[];
  can_send: boolean;
  blocked: 'unpaid' | 'closed' | null;
  visible_until: string | null;
  max_length: number;
};

/** AI の要約と返信案（店だけ） */
export type Assist = { summary: string[]; draft: string | null };

// ---- Server Action と画面の間 ----

export type ReadInput = { upToId: number; publicId?: string };
/** 既読のあとの未読の数。できなかったら null（次の更新でやりなおす） */
export type ReadAction = (input: ReadInput) => Promise<{ unread: number } | null>;

type Failure = { ok: false; kind: FailureKind; message: string };

/** clientId は、同じ文のやり直しで 2 件にしないための印 */
export type SendInput = { publicId: string; clientId: string; body: string };
export type SendResult = { ok: true } | Failure;
export type SendAction = (input: SendInput) => Promise<SendResult>;

export type AssistResult = { ok: true; assist: Assist } | Failure;
export type AssistAction = (publicId: string) => Promise<AssistResult>;
