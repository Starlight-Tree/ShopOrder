// チャット（docs/api.md「チャット（P3）」）の画面側の型と、サーバーが作るカードの読み取り。
import type { UIMessage } from 'ai';
import type { Cart, CheckoutProposal, OrderItem, OrderStatus } from '../lib/contract';
import type { UnavailableReason } from '../lib/types';

export type ChatVariant = {
  variant_id: number;
  size: string;
  temperature: string;
  price_lumi: number;
  available: boolean;
  unavailable_reason: UnavailableReason | null;
};

export type ChatItem = { item_id: number; code: string; name: string; category: string; allergens: string[]; variants: ChatVariant[] };

export type ChatOrder = {
  public_id: string;
  pickup_no: number;
  status: OrderStatus;
  status_label: string;
  store: { id: number; name: string };
  total_lumi: number;
  placed_at: string;
  items: OrderItem[];
};

/** サーバーがツールの結果から作るカード。確定ボタンは confirm にだけ出す（docs/decisions/0003） */
export type ChatCard =
  | { kind: 'products'; items: ChatItem[] }
  | { kind: 'cart'; cart: Cart }
  | { kind: 'confirm'; proposal: CheckoutProposal }
  | { kind: 'orders'; orders: ChatOrder[] }
  | { kind: 'order'; order: ChatOrder };

export type ChatThread = {
  id: string;
  store: { id: number; name: string };
  created_at: string;
  messages: { id: number; role: 'user' | 'assistant'; content: string; cards: unknown[]; created_at: string }[];
  /** この会話の確認カードから確定した注文。無ければ、項目が無い */
  placed_orders?: { proposal_id: string; public_id: string }[];
};

export type ChatUIMessage = UIMessage<unknown, { card: unknown }>;

/** 画面に出す 1 つの発言 */
export type ChatEntry = { id: string; role: 'user' | 'assistant'; text: string; cards: ChatCard[] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** カードの種類と、描くのに要る項目があるかだけを見る。知らない種類・形が違うものは null（出さない） */
export function parseCard(raw: unknown): ChatCard | null {
  if (!isObject(raw)) return null;
  switch (raw.kind) {
    case 'products':
      return Array.isArray(raw.items) ? (raw as ChatCard) : null;
    case 'cart':
      return isObject(raw.cart) && Array.isArray(raw.cart.lines) ? (raw as ChatCard) : null;
    case 'confirm':
      return isObject(raw.proposal) && typeof raw.proposal.id === 'string' && Array.isArray(raw.proposal.lines) ? (raw as ChatCard) : null;
    case 'orders':
      return Array.isArray(raw.orders) ? (raw as ChatCard) : null;
    case 'order':
      return isObject(raw.order) && typeof raw.order.public_id === 'string' ? (raw as ChatCard) : null;
    default:
      return null;
  }
}
