import { describe, expect, it } from 'vitest';
import { cart, proposal } from '../lib/shop/testing';
import { currentProposalId, historyMessages, lastUserText, orderKeyOf, orderText, toEntries } from './convert';
import { isValidToken } from '../lib/shop/input';
import type { ChatThread } from './types';

const PID = proposal().id;
const confirmCard = (id = PID) => ({ kind: 'confirm', proposal: proposal({ id }), action: { type: 'place_order', label: '注文を確定する' } });
const cartCard = (version = 3) => ({ kind: 'cart', cart: cart({ version }) });
const said = (id: number, cards: unknown[], content = '文'): ChatThread['messages'][number] => ({ id, role: 'assistant', content, cards, created_at: '2026-11-21T10:00:00Z' });
const entries = (...messages: ChatThread['messages']) => toEntries(historyMessages({ messages }));

describe('会話を画面の形にする', () => {
  it('保存済みの会話は、本文とカードの順に出る。知らない種類・形の違うカードは出さない', () => {
    const [entry] = entries(said(1, [cartCard(), { kind: 'refund' }, { kind: 'cart' }, 'x', confirmCard()]));
    expect(entry).toMatchObject({ role: 'assistant', text: '文' });
    expect(entry?.cards.map((c) => c.kind)).toEqual(['cart', 'confirm']);
  });

  it('途中で届く発言は、文を改行でつなぎ、カートのカードは最後の 1 枚だけにする。まだ空の応答は出さない', () => {
    const live = toEntries([
      { id: 'a', role: 'assistant', parts: [{ type: 'text', text: '1 つ目' }, { type: 'data-card', data: cartCard(3) }, { type: 'data-card', data: cartCard(4) }, { type: 'text', text: '2 つ目' }] },
      { id: 'b', role: 'assistant', parts: [{ type: 'step-start' }] },
    ]);
    expect(live).toHaveLength(1);
    expect(live[0]?.text).toBe('1 つ目\n2 つ目');
    expect(live[0]?.cards).toMatchObject([{ kind: 'cart', cart: { version: 4 } }]);
  });

  it('注文の状況に出した注文は、一覧のカードからは外す', () => {
    const order = (public_id: string) => ({ public_id, items: [] });
    const [both] = entries(said(1, [{ kind: 'orders', orders: [order('AAAA'), order('BBBB')] }, { kind: 'order', order: order('AAAA') }]));
    expect(both?.cards).toMatchObject([{ kind: 'orders', orders: [{ public_id: 'BBBB' }] }, { kind: 'order' }]);
    const [one] = entries(said(1, [{ kind: 'orders', orders: [order('AAAA')] }, { kind: 'order', order: order('AAAA') }]));
    expect(one?.cards.map((c) => c.kind)).toEqual(['order']);
  });

  it('送る文は、最後の利用者の発言', () => {
    const user = (id: string, text: string) => ({ id, role: 'user' as const, parts: [{ type: 'text' as const, text }] });
    expect(lastUserText([user('1', '前'), user('2', '後'), { id: '3', role: 'assistant', parts: [] }])).toBe('後');
    expect(lastUserText([])).toBe('');
  });
});

describe('確定できる確認カード', () => {
  it('いちばん新しいカートか確認が、確認カードのときだけ', () => {
    expect(currentProposalId(entries(said(1, [cartCard()]), said(2, [confirmCard()]), said(3, [], '「はい」では確定しません')))).toBe(PID);
    expect(currentProposalId(entries(said(1, [confirmCard()]), said(2, [cartCard()])))).toBeNull();
    expect(currentProposalId(entries(said(1, [confirmCard('old-proposal')]), said(2, [confirmCard()])))).toBe(PID);
    expect(currentProposalId([])).toBeNull();
  });

  it('冪等キーは提案の ID だけで決まり、API へ渡せる形', () => {
    expect(orderKeyOf(PID)).toBe(`chat-${PID}`);
    expect(isValidToken(orderKeyOf(PID))).toBe(true);
  });
});

it.each([
  ['M', 'hot', 'カフェラテのMをホットで1つ'],
  ['L', 'ice', 'カフェラテのLをアイスで1つ'],
  ['M', '-', 'カフェラテのMを1つ'],
  ['-', '-', 'カフェラテを1つ'],
])('商品のボタンが送る文: %s・%s', (size, temperature, text) => {
  expect(orderText({ name: 'カフェラテ' }, { size, temperature })).toBe(text);
});
