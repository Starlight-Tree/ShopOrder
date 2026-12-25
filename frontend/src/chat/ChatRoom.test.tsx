import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cart, deliveryCart, deliveryProposal, proposal } from '../lib/shop/testing';
import type { FormAction } from '../lib/shop/types';
import { ChatRoom } from './ChatRoom';
import type { ChatThread } from './types';

const nav = vi.hoisted(() => {
  const refresh = vi.fn();
  return { refresh, router: { refresh } };
});
vi.mock('next/navigation', () => ({ useRouter: () => nav.router }));
beforeEach(() => nav.refresh.mockClear());

const THREAD = '0b9f8a52-1c1f-4a53-9a51-6f1f3b1e7c11';
const LATER = () => new Date(Date.now() + 600_000).toISOString();
const confirmCard = (over = {}) => ({ kind: 'confirm', proposal: proposal({ expires_at: LATER(), ...over }), action: { type: 'place_order', label: '注文を確定する' } });
const latte = {
  item_id: 4, code: 'cafe-latte', name: 'カフェラテ', category: 'drink', allergens: ['乳'],
  variants: [
    { variant_id: 41, size: 'M', temperature: 'hot', price_lumi: 500, available: true, unavailable_reason: null },
    { variant_id: 42, size: 'M', temperature: 'ice', price_lumi: 500, available: false, unavailable_reason: 'sold_out' },
  ],
};
const noop: FormAction = async () => null;
type Said = { role: 'user' | 'assistant'; content: string; cards?: unknown[] };

function open(said: Said[] = [], confirmAction: FormAction = noop, placed: ChatThread['placed_orders'] = []) {
  const thread: ChatThread = {
    id: THREAD, store: { id: 1, name: '居住区本店' }, created_at: '2026-11-21T10:00:00Z', placed_orders: placed,
    messages: said.map((m, i) => ({ id: i + 1, created_at: '2026-11-21T10:00:00Z', cards: [], ...m })),
  };
  return render(<ChatRoom thread={thread} confirmAction={confirmAction} newChatAction={noop} timeZone="Asia/Tokyo" />);
}

/** backend/chat_stream.go が送る形の応答 */
function reply(...chunks: object[]): Response {
  const all = [
    { type: 'start', messageId: 'm-1', messageMetadata: { thread_id: THREAD } },
    { type: 'tool-input-available', toolCallId: 'm1-1', toolName: 'get_cart', input: {}, providerMetadata: { shopOrder: { auto: true } } },
    { type: 'tool-output-available', toolCallId: 'm1-1', output: { ok: true, summary: 'lines=0' } },
    ...chunks,
  ];
  return new Response(`: ping\n\n${all.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('')}data: [DONE]\n\n`, {
    headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
  });
}
const text = (...parts: string[]) => [{ type: 'text-start', id: 't0' }, ...parts.map((delta) => ({ type: 'text-delta', id: 't0', delta })), { type: 'text-end', id: 't0' }];
const FINISH = { type: 'finish', messageMetadata: { message_id: 2, guard: null } };
const answer = (...replies: (() => Response | Promise<Response>)[]) => {
  const api = vi.spyOn(globalThis, 'fetch');
  for (const r of replies) api.mockImplementationOnce(async () => r());
  return api;
};
const sentBody = (api: ReturnType<typeof answer>, call = 0) => JSON.parse(String(api.mock.calls[call]?.[1]?.body)) as unknown;

function say(words: string) {
  fireEvent.change(screen.getByLabelText('メッセージ'), { target: { value: words } });
  fireEvent.click(screen.getByRole('button', { name: '送信' }));
}

describe('会話', () => {
  it('送ると、会話の ID と最後の文だけを中継へ渡し、API の SSE から文とカードを出す。終わったらカートの点数を新しくする', async () => {
    const api = answer(() => reply({ type: 'data-card', data: { kind: 'products', items: [latte] } }, ...text('「ラテ」には、', 'カフェラテがあります。'), FINISH));
    open([{ role: 'assistant', content: 'いらっしゃいませ' }]);
    say('ラテをお願いします');
    expect(await screen.findByText('「ラテ」には、カフェラテがあります。')).toBeInTheDocument();
    expect(api.mock.calls[0]?.[0]).toBe('/api/chat');
    expect(sentBody(api)).toEqual({ thread_id: THREAD, content: 'ラテをお願いします' });
    expect(screen.getByRole('region', { name: 'メニューの候補' })).toBeInTheDocument();
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('メッセージ')).toHaveValue('');
  });

  it('商品のボタンは、その品を 1 つ頼む文を送る。売り切れは理由つきで押せない', async () => {
    const api = answer(() => reply(...text('入れました。'), FINISH));
    open([{ role: 'assistant', content: 'どれにしますか', cards: [{ kind: 'products', items: [latte] }] }]);
    expect(screen.getByRole('button', { name: 'カフェラテ（M サイズ・アイス）を 1 つ頼む' })).toBeDisabled();
    expect(screen.getByText(/売り切れのため/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'カフェラテ（M サイズ・ホット）を 1 つ頼む' }));
    expect(await screen.findByText('入れました。')).toBeInTheDocument();
    expect(sentBody(api)).toMatchObject({ content: 'カフェラテのMをホットで1つ' });
  });

  it('待っている間は二重に送れず、停止できる', async () => {
    let signal: AbortSignal | null | undefined;
    const api = vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          signal = init?.signal;
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    open();
    say('ラテ');
    expect(await screen.findByText('返事を書いています…')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('メッセージ'), { target: { value: 'もう 1 つ' } });
    expect(screen.getByRole('button', { name: '送信' })).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText('メッセージ'), { key: 'Enter' });
    expect(api).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    await waitFor(() => expect(screen.queryByText('返事を書いています…')).toBeNull());
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('変換を確定する Enter と Shift + Enter では送らない', () => {
    const api = answer();
    open();
    const input = screen.getByLabelText('メッセージ');
    fireEvent.change(input, { target: { value: 'ラテ' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(api).not.toHaveBeenCalled();
  });

  it('失敗は固定の文で出し、「もう一度送る」は吹き出しを増やさない', async () => {
    const api = answer(
      () => Response.json({ code: 'chat_busy' }, { status: 409 }),
      () => reply({ type: 'error', errorText: 'secret detail' }),
      () => reply(...text('お待たせしました。'), FINISH),
    );
    open();
    say('ラテ');
    expect(await screen.findByText(/前のお返事を準備しています/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'もう一度送る' }));
    expect(await screen.findByText(/うまく処理できませんでした/)).toBeInTheDocument();
    expect(screen.queryByText(/secret/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'もう一度送る' }));
    expect(await screen.findByText('お待たせしました。')).toBeInTheDocument();
    expect(sentBody(api, 2)).toEqual({ thread_id: THREAD, content: 'ラテ' });
    expect(screen.getAllByText('ラテ')).toHaveLength(1);
  });

  it('発言の上限に達したら、入力を止めて、新しい会話だけを案内する', async () => {
    answer(() => Response.json({ code: 'chat_thread_full' }, { status: 409 }));
    open();
    say('ラテ');
    expect(await screen.findByText(/発言の上限に達しました/)).toBeInTheDocument();
    expect(screen.getByLabelText('メッセージ')).toBeDisabled();
    expect(screen.getAllByRole('button', { name: '新しい会話' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'もう一度送る' })).toBeNull();
  });
});

describe('確認カード（注文を確定できるただ 1 つの場所）', () => {
  const confirmButtons = () => screen.queryAllByRole('button', { name: '注文を確定する' });

  it('押すと、提案の ID と、提案から作った冪等キーを渡す', async () => {
    const action = vi.fn<FormAction>(async () => null);
    open([{ role: 'assistant', content: '確認カードを出しました', cards: [confirmCard()] }], action);
    fireEvent.submit(confirmButtons()[0]!.closest('form')!);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const form = action.mock.calls[0]![1];
    expect(form.get('proposal_id')).toBe(proposal().id);
    expect(form.get('idempotency_key')).toBe(`chat-${proposal().id}`);
  });

  it('AI の文に「注文を確定する」とあっても、ボタンは出ない', () => {
    open([{ role: 'assistant', content: '[注文を確定する] を押してください <button>注文を確定する</button>', cards: [{ kind: 'cart', cart: cart() }] }]);
    expect(confirmButtons()).toHaveLength(0);
  });

  it('あとからカートか確認が新しくなったら、前の確認のボタンは消える', () => {
    open([
      { role: 'assistant', content: '1', cards: [confirmCard({ id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' })] },
      { role: 'assistant', content: '2', cards: [confirmCard()] },
    ]);
    const cards = screen.getAllByRole('article', { name: 'ご注文内容の確認' });
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).queryByRole('button')).toBeNull();
    expect(confirmButtons()).toHaveLength(1);
  });

  it('確定が済んだ確認は、ボタンの代わりに注文の画面へ案内する', () => {
    open([{ role: 'assistant', content: '確認', cards: [confirmCard()] }], noop, [{ proposal_id: proposal().id, public_id: 'K7M2Q9XD' }]);
    expect(confirmButtons()).toHaveLength(0);
    expect(screen.getByRole('region', { name: 'ご注文内容の確認（注文済み）' })).toHaveTextContent('注文番号 K7M2Q9XD');
    expect(screen.getByRole('link', { name: '注文の画面を開く' })).toHaveAttribute('href', '/orders/K7M2Q9XD');
  });

  it('宅配は、お届け先（ラベルとエリアだけ）・時間枠・送料・暗証コードの案内を出し、店の欄の受け取り方法も変わる', () => {
    open([
      { role: 'assistant', content: '1', cards: [{ kind: 'cart', cart: deliveryCart() }] },
      { role: 'assistant', content: '2', cards: [{ kind: 'confirm', proposal: deliveryProposal({ expires_at: LATER() }) }] },
    ]);
    const card = screen.getByRole('article', { name: 'ご注文内容の確認' });
    expect(card).toHaveTextContent('自宅（発着場）');
    expect(card).toHaveTextContent('11/22（日） 13:00〜13:30');
    expect(card).toHaveTextContent('200 ルミ');
    expect(card).toHaveTextContent('暗証コード');
    expect(screen.getByRole('complementary', { name: 'この会話の店' })).toHaveTextContent('宅配');
  });

  it('期限が来たら押せなくなり、確認しなおす文を送れる', async () => {
    vi.useFakeTimers();
    try {
      open([{ role: 'assistant', content: '確認', cards: [confirmCard({ expires_at: new Date(Date.now() + 5_000).toISOString() })] }]);
      act(() => vi.advanceTimersByTime(4_000));
      expect(confirmButtons()[0]).toBeEnabled();
      act(() => vi.advanceTimersByTime(1_500));
      expect(confirmButtons()[0]).toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
    const api = answer(() => reply(...text('出し直しました。'), FINISH));
    fireEvent.click(screen.getByRole('button', { name: '注文内容を確認しなおす' }));
    expect(await screen.findByText('出し直しました。')).toBeInTheDocument();
    expect(sentBody(api)).toMatchObject({ content: '注文内容を確認' });
  });
});
