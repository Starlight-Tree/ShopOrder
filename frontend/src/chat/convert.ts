// 保存済みの会話と、SSE で届く途中の発言を、同じ形（ChatEntry）にそろえる純粋な関数。
import type { Fulfillment } from '../lib/contract';
import { variantLabel } from '../lib/shop/labels';
import type { ChatCard, ChatEntry, ChatItem, ChatThread, ChatUIMessage, ChatVariant } from './types';
import { parseCard } from './types';

/** GET /api/chat/threads/{id} の発言を、useChat の初期値にする */
export function historyMessages(thread: Pick<ChatThread, 'messages'>): ChatUIMessage[] {
  return thread.messages.map((m) => ({
    id: `h${m.id}`,
    role: m.role,
    parts: [{ type: 'text' as const, text: m.content }, ...m.cards.map((card) => ({ type: 'data-card' as const, data: card }))],
  }));
}

function textOf(message: ChatUIMessage): string {
  return message.parts
    .flatMap((p) => (p.type === 'text' && p.text ? [p.text] : []))
    .join('\n'); // サーバーが保存する本文と同じつなぎ方（backend/chat_agent.go の finishRun）
}

/**
 * 1 つの応答のカードを、重ならないようにまとめる。
 * - カートは、最後の 1 枚だけ（サーバーが保存するときと同じ。backend/chat_agent.go の compactCards）
 * - 注文の状況（order）に出した注文は、一覧（orders）から外す（AI は、一覧で注文を探してから状況を引く）
 */
function compactCards(cards: ChatCard[]): ChatCard[] {
  const lastCart = cards.map((c) => c.kind).lastIndexOf('cart');
  const shown = new Set(cards.flatMap((c) => (c.kind === 'order' ? [c.order.public_id] : [])));
  return cards.flatMap((c, i): ChatCard[] => {
    if (c.kind === 'cart') return i === lastCart ? [c] : [];
    if (c.kind !== 'orders') return [c];
    const orders = c.orders.filter((o) => !shown.has(o.public_id));
    return orders.length > 0 ? [{ ...c, orders }] : [];
  });
}

export function toEntries(messages: ChatUIMessage[]): ChatEntry[] {
  return messages.flatMap((m) => {
    if (m.role !== 'user' && m.role !== 'assistant') return [];
    const cards = compactCards(m.parts.flatMap((p) => (p.type === 'data-card' ? (parseCard(p.data) ?? []) : [])));
    const text = textOf(m);
    // 本文もカードもまだ届いていない応答は、空の吹き出しにせず、待機の表示に任せる
    return text || cards.length > 0 ? [{ id: m.id, role: m.role, text, cards }] : [];
  });
}

export function lastUserText(messages: ChatUIMessage[]): string {
  const message = messages.filter((m) => m.role === 'user').at(-1);
  return message ? textOf(message) : '';
}

const latestCartCard = (entries: ChatEntry[]) =>
  entries
    .flatMap((e) => e.cards)
    .filter((c) => c.kind === 'cart' || c.kind === 'confirm')
    .at(-1);

/**
 * 今も確定できる確認カードの提案 ID。会話の中でいちばん新しい「カートか確認」のカードが確認のときだけ
 * （後からカートが変わった確認と、出し直す前の確認は、確定ボタンを押せなくする。最後の判断は API がする）
 */
export function currentProposalId(entries: ChatEntry[]): string | null {
  const card = latestCartCard(entries);
  return card?.kind === 'confirm' ? card.proposal.id : null;
}

/** 会話の中で最後に分かった受け取り方法。まだカートのカードが無ければ null */
export function currentFulfillment(entries: ChatEntry[]): Fulfillment | null {
  const card = latestCartCard(entries);
  if (!card) return null;
  return card.kind === 'cart' ? card.cart.fulfillment : card.proposal.fulfillment;
}

/** 確定の冪等キー。提案の ID から作るので、画面を読み直して押し直しても、注文は 1 つ。API は、この形で「もう確定した確認」を見分ける（docs/api.md） */
export const orderKeyOf = (proposalId: string) => `chat-${proposalId}`;

/** 商品のカードのボタンが送る文（例: カフェラテのMをホットで1つ） */
export function orderText(item: Pick<ChatItem, 'name'>, v: Pick<ChatVariant, 'size' | 'temperature'>): string {
  const size = v.size !== '-' ? `の${v.size}` : '';
  const temperature = v.temperature !== '-' ? `${{ hot: 'ホット', ice: 'アイス' }[v.temperature] ?? v.temperature}で` : '';
  return `${item.name}${size}を${temperature}1つ`;
}

export const itemButtonLabel = (item: Pick<ChatItem, 'name'>, v: Pick<ChatVariant, 'size' | 'temperature'>) => `${item.name}（${variantLabel(v)}）を 1 つ頼む`;
