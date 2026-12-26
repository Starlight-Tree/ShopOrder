import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closedThread, message, thread } from './testing';
import { Thread } from './Thread';
import type { SendAction, SendResult } from './types';

vi.mock('next/navigation', () => ({ usePathname: () => '/orders/K7M2Q9XD' }));

const okSend = () => vi.fn<SendAction>(async () => ({ ok: true }));
type Over = Partial<Parameters<typeof Thread>[0]>;
const tree = (over: Over = {}) => <Thread side="customer" publicId="K7M2Q9XD" fulfillment="delivery" thread={thread()} timeZone="Asia/Tokyo" sendAction={okSend()} {...over} />;
const box = () => screen.getByLabelText('連絡の文') as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const send = () => fireEvent.click(screen.getByRole('button', { name: '送る' }));
const rows = () => within(screen.getByRole('list', { name: '状態と連絡（古い順）' })).getAllByRole('listitem').map((li) => li.textContent);

const long = (n: number) => 'あ'.repeat(n);

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('時系列', () => {
  it('状態と連絡を、届いた順に 1 本で並べる。自分の発言と、相手の名前が分かる', () => {
    render(tree({ thread: thread({ items: [
      { type: 'event', status: 'placed', at: '2026-12-26T05:08:00Z' },
      message({ id: 5, mine: true, at: '2026-12-26T05:12:00Z' }),
      message({ id: 6, from: 'store', name: '居住区本店', body: 'はい', at: '2026-12-26T05:13:00Z' }),
    ] }) }));
    expect(rows()).toEqual(['14:08注文を確定しました', '14:12あなた少し早めに届けてもらえますか', '14:13お店（居住区本店）はい']);
    expect(screen.getByText('少し早めに届けてもらえますか').closest('li')).toHaveClass('th-mine');
    expect(screen.getByText('はい').closest('li')).not.toHaveClass('th-mine');
  });

  it('本文は文字として出す（HTML にしない）。知らない状態は出さない', () => {
    render(tree({ thread: thread({ items: [message({ body: '<img src=x onerror=alert(1)>' }), { type: 'event', status: 'mystery', at: '2026-12-26T05:50:00Z' }] }) }));
    expect(document.querySelector('.th-log img')).toBeNull();
    expect(rows()).toHaveLength(1);
  });

  it('日をまたぐときは、日が変わる所に日付も出す', () => {
    render(tree({ thread: thread({ items: [
      { type: 'event', status: 'placed', at: '2026-12-25T05:08:00Z' },
      { type: 'event', status: 'paid', at: '2026-12-25T05:09:00Z' },
      { type: 'event', status: 'delivering', at: '2026-12-26T05:55:00Z' },
    ] }) }));
    expect(rows()).toEqual(['12/25 14:08注文を確定しました', '14:09お支払いを確認しました', '12/26 14:55配達中です']);
  });

  it('latest: 新しい方から決めた件数だけ出し、「前の N 件を見る」で全部出す', () => {
    render(tree({ side: 'courier', latest: 2 }));
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '前の 1 件を見る' }));
    expect(rows()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /前の/ })).toBeNull();
  });
});

describe('入力欄', () => {
  it('よく使う文は、押すと欄に入るだけ（送らない）。フォーカスは欄へ移る', () => {
    const sendAction = okSend();
    render(tree({ sendAction }));
    expect(screen.getByRole('button', { name: '送る' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'いまどのあたりですか' }));
    expect(box()).toHaveValue('いまどのあたりですか');
    expect(box()).toHaveFocus();
    expect(sendAction).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '送る' })).toBeEnabled();
  });

  it('店頭の注文には、配達の文を出さない', () => {
    render(tree({ fulfillment: 'pickup' }));
    expect(screen.queryByRole('button', { name: 'いまどのあたりですか' })).toBeNull();
    expect(screen.getByRole('button', { name: '少し遅れても大丈夫です' })).toBeInTheDocument();
  });

  it('文字数はコードポイントで数え、上限で止める。絵文字も 1 文字', () => {
    render(tree());
    type('あ😀');
    expect(screen.getByText('2 / 200 文字')).toBeInTheDocument();
    type('😀'.repeat(200));
    expect(box().value).toBe('😀'.repeat(200));
    type(`${'😀'.repeat(200)}あ`);
    expect(box().value).toBe('😀'.repeat(200));
    expect(screen.getByRole('status')).toHaveTextContent('（これ以上は書けません）');
  });

  it('変換の途中では切らず、確定したときに切る', () => {
    render(tree());
    fireEvent.compositionStart(box());
    fireEvent.input(box(), { target: { value: long(203) }, isComposing: true });
    expect(box().value).toHaveLength(203);
    fireEvent.compositionEnd(box());
    expect(box().value).toHaveLength(200);
  });

  it('送ると、前後の空白を除いた文と UUID を渡し、欄を空にする', async () => {
    const sendAction = okSend();
    const onSent = vi.fn();
    render(tree({ sendAction, onSent }));
    type(' 着いたら、連絡をください ');
    send();
    await waitFor(() => expect(box()).toHaveValue(''));
    expect(sendAction).toHaveBeenCalledExactlyOnceWith({
      publicId: 'K7M2Q9XD',
      clientId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      body: '着いたら、連絡をください',
    });
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('失敗したら、文を残して理由を出す。同じ文のやり直しでは client_id が変わらず、送れたあと・文を変えたあとは新しくなる', async () => {
    const results: (SendResult | Error)[] = [new Error('network'), { ok: false, kind: 'unreachable', message: 'つながりません' }, { ok: true }, { ok: false, kind: 'error', message: '失敗' }, { ok: true }];
    const sendAction = vi.fn<SendAction>(async () => {
      const next = results.shift()!;
      if (next instanceof Error) throw next;
      return next;
    });
    render(tree({ sendAction }));
    type('同じ文');
    send();
    expect(await screen.findByRole('alert')).toHaveTextContent('うまくいきませんでした');
    expect(box()).toHaveValue('同じ文');
    send();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('つながりません'));
    send();
    await waitFor(() => expect(box()).toHaveValue(''));
    expect(screen.queryByRole('alert')).toBeNull();

    type('同じ文');
    send();
    await screen.findByRole('alert');
    type('直した文');
    send();
    await waitFor(() => expect(box()).toHaveValue(''));
    const ids = sendAction.mock.calls.map(([input]) => input.clientId);
    expect(new Set(ids.slice(0, 3)).size).toBe(1);
    expect(new Set(ids.slice(2)).size).toBe(3);
  });

  it('同じ瞬間に 2 回押しても、1 回だけ送る', async () => {
    let done: (r: SendResult) => void = () => {};
    const sendAction = vi.fn<SendAction>(() => new Promise((resolve) => (done = resolve)));
    render(tree({ sendAction }));
    type('x');
    const form = box().closest('form')!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(sendAction).toHaveBeenCalledTimes(1);
    await act(async () => done({ ok: true }));
  });

  it('5 秒ごとの更新で新しい連絡が届いても、更新が失敗しても（null）、書きかけの文と時系列が残る', () => {
    const view = render(tree());
    type('書きかけ');
    view.rerender(tree({ thread: thread({ items: [...thread().items, message({ id: 9, from: 'store', name: '居住区本店', body: '新しい連絡' })] }) }));
    expect(screen.getByText('新しい連絡')).toBeInTheDocument();
    expect(box()).toHaveValue('書きかけ');
    view.rerender(tree({ thread: null }));
    expect(screen.getByText('新しい連絡')).toBeInTheDocument();
    expect(box()).toHaveValue('書きかけ');
  });
});

describe('送れない・読めないとき', () => {
  it('終わった注文: 理由と期限を出し、入力欄を出さない', () => {
    render(tree({ thread: closedThread({ items: [message()] }) }));
    expect(screen.getByText('お届けが済んだので、連絡は送れません')).toBeInTheDocument();
    expect(screen.getByText('これまでの連絡は、1/25 まで見られます。')).toBeInTheDocument();
    expect(screen.queryByLabelText('連絡の文')).toBeNull();
  });

  it('1 回も読めていなければ、連絡だけを諦める', () => {
    render(tree({ thread: null }));
    expect(screen.getByText('連絡を読み込めませんでした')).toBeInTheDocument();
    expect(screen.queryByLabelText('連絡の文')).toBeNull();
  });
});
