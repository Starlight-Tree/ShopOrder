import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoticeBell } from './NoticeBell';
import { NOTICE_POLL_MS, NoticePolling, NoticeProvider, useReadOnView } from './NoticeProvider';
import { feed, notice } from './testing';
import type { NoticeFeed, ReadAction, Side } from './types';

const nav = vi.hoisted(() => ({ pathname: '/orders' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

const NOW = Date.parse('2026-12-26T06:10:00Z');
const okRead = (unread = 0) => vi.fn<ReadAction>(async () => ({ unread }));
const bell = () => screen.getByRole('button', { name: /^お知らせ/ });

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

type Over = { side?: Side; feed?: NoticeFeed | null; readAction?: ReadAction; children?: React.ReactNode };
const tree = ({ side = 'customer', feed: f = feed(), readAction = okRead(), children = <NoticeBell /> }: Over = {}) => (
  <NoticeProvider side={side} feed={f} timeZone="Asia/Tokyo" readAction={readAction} reloadUrl="/api/notifications">
    {children}
  </NoticeProvider>
);

beforeEach(() => {
  nav.pathname = '/orders';
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  setVisibility('visible');
});

describe('お知らせのボタンと一覧', () => {
  it('未読の数を、文字でも読み上げられる形で出す。0 件なら出さない', () => {
    const view = render(tree({ feed: feed({ unread: 3 }) }));
    expect(bell()).toHaveAccessibleName('お知らせ（未読 3 件）');
    view.rerender(tree({ feed: feed({ unread: 0, items: [notice({ read: true })], unread_messages: [] }) }));
    expect(bell()).toHaveAccessibleName('お知らせ');
  });

  it('押すと開き（aria-expanded・aria-controls）、文・番号・時刻・未読の印と、注文の画面へのリンクを出す', () => {
    render(tree({ feed: feed({ items: [notice(), notice({ id: 80, kind: 'ready', read: true, at: '2026-12-24T23:42:00Z', order: { public_id: 'B2222222', pickup_no: 8, fulfillment: 'pickup' } })] }) }));
    expect(bell()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(bell());
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('region', { name: 'お知らせ' });
    expect(bell()).toHaveAttribute('aria-controls', panel.id);
    const [unread, read] = within(panel).getAllByRole('link');
    expect(unread).toHaveTextContent('お店から連絡が届きました受付番号 14・今日 14:49未読');
    expect(unread).toHaveAttribute('href', '/orders/K7M2Q9XD#contact');
    expect(read).toHaveTextContent('受け取れます。お店のカウンターへどうぞ受け取り番号 8・12/25 08:42');
    expect(read).not.toHaveTextContent('未読');
  });

  it('Esc で閉じて、フォーカスをボタンへ戻す。外側を押しても閉じる。一覧の中を押しても閉じない', () => {
    render(tree({ children: <><NoticeBell /><p>本文</p></> }));
    fireEvent.click(bell());
    screen.getByRole('link').focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'お知らせ' })).toBeNull();
    expect(bell()).toHaveFocus();

    fireEvent.click(bell());
    fireEvent.pointerDown(screen.getByRole('heading', { name: 'お知らせ' }));
    expect(screen.getByRole('region', { name: 'お知らせ' })).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByText('本文'));
    expect(screen.queryByRole('region', { name: 'お知らせ' })).toBeNull();
  });

  it('Tab で一覧の外へ出ると閉じる。行を押しても閉じる', () => {
    render(tree({ children: <><NoticeBell /><button type="button">次</button></> }));
    fireEvent.click(bell());
    screen.getByRole('link').focus();
    act(() => screen.getByRole('button', { name: '次' }).focus());
    expect(screen.queryByRole('region', { name: 'お知らせ' })).toBeNull();
    fireEvent.click(bell());
    const link = screen.getByRole('link');
    link.addEventListener('click', (e) => e.preventDefault()); // jsdom は画面の移動をしない
    fireEvent.click(link);
    expect(screen.queryByRole('region', { name: 'お知らせ' })).toBeNull();
  });

  it('「すべて既読にする」: 出している一覧の最大の番号まで。未読の印と数が消え、フォーカスはボタンへ戻る', async () => {
    const readAction = okRead();
    render(tree({ readAction, feed: feed({ unread: 2, items: [notice({ id: 95 }), notice({ id: 91 })] }) }));
    fireEvent.click(bell());
    fireEvent.click(screen.getByRole('button', { name: 'すべて既読にする' }));
    await waitFor(() => expect(bell()).toHaveAccessibleName('お知らせ'));
    expect(readAction).toHaveBeenCalledExactlyOnceWith({ upToId: 95, publicId: undefined });
    expect(screen.queryByText('未読')).toBeNull();
    expect(screen.queryByRole('button', { name: 'すべて既読にする' })).toBeNull();
    expect(bell()).toHaveFocus();
  });

  it('既読にできなければ、理由を出して、未読のままにする', async () => {
    render(tree({ readAction: vi.fn(async () => null) }));
    fireEvent.click(bell());
    fireEvent.click(screen.getByRole('button', { name: 'すべて既読にする' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('既読にできませんでした');
    expect(bell()).toHaveAccessibleName('お知らせ（未読 1 件）');
  });

  it.each([
    ['customer', '注文すると、進み具合がここに届きます。'],
    ['store', 'お客さまや配達員に動きがあると、ここに届きます。'],
    ['courier', '担当の配達に動きがあると、ここに届きます。'],
  ] as const)('0 件（%s）: 空の文。「すべて既読にする」は出さない', (side, text) => {
    render(tree({ side, feed: feed({ unread: 0, items: [], unread_messages: [] }) }));
    fireEvent.click(bell());
    expect(screen.getByText('お知らせはまだありません')).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'すべて既読にする' })).toBeNull();
  });

  it('1 回も読めていなければ、「まだありません」と言わず、読み込めなかったと出す', () => {
    render(tree({ feed: null }));
    fireEvent.click(bell());
    expect(screen.getByText('お知らせを読み込めませんでした')).toBeInTheDocument();
    expect(screen.queryByText('お知らせはまだありません')).toBeNull();
  });

  it('サーバーの描画の取り直しで新しくなる。1 回失敗しても（null）、前の分を出し続け、開いた一覧も閉じない', () => {
    const view = render(tree());
    fireEvent.click(bell());
    view.rerender(tree({ feed: feed({ unread: 2, items: [notice({ id: 92 }), notice()] }) }));
    expect(screen.getAllByRole('link')).toHaveLength(2);
    view.rerender(tree({ feed: null }));
    expect(bell()).toHaveAccessibleName('お知らせ（未読 2 件）');
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });

  it('お知らせの無い画面（店の決まっていない店長）では、ボタンを出さない', () => {
    render(<NoticeProvider side="store" enabled={false} feed={null} timeZone="Asia/Tokyo" readAction={okRead()}><NoticeBell /></NoticeProvider>);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('顧客のお知らせの取り直し', () => {
  const stub = (reply: () => Response) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => reply());
  const polling = <><NoticePolling /><NoticeBell /></>;
  const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
  });

  it('30 秒ごと・タブに戻ったとき・画面を移ったときに、お知らせだけを取り直す。隠れたタブでは取らない', async () => {
    const api = stub(() => Response.json(feed({ unread: 5 })));
    const view = render(tree({ children: polling }));
    expect(api).not.toHaveBeenCalled(); // 最初の分は、サーバーの描画が読んでいる
    await flush(NOTICE_POLL_MS);
    expect(api).toHaveBeenCalledExactlyOnceWith('/api/notifications', { cache: 'no-store' });
    expect(bell()).toHaveAccessibleName('お知らせ（未読 5 件）');

    act(() => setVisibility('hidden'));
    await flush(NOTICE_POLL_MS * 3);
    expect(api).toHaveBeenCalledTimes(1);
    act(() => setVisibility('visible'));
    await flush();
    expect(api).toHaveBeenCalledTimes(2);

    nav.pathname = '/cart';
    view.rerender(tree({ children: polling }));
    await flush();
    expect(api).toHaveBeenCalledTimes(3);
  });

  it('失敗したら（5xx・つながらない）、前の分を出し続ける', async () => {
    stub(() => Response.json({ code: 'unavailable' }, { status: 502 }));
    render(tree({ children: polling }));
    await flush(NOTICE_POLL_MS);
    expect(bell()).toHaveAccessibleName('お知らせ（未読 1 件）');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('failed'));
    await flush(NOTICE_POLL_MS);
    expect(bell()).toHaveAccessibleName('お知らせ（未読 1 件）');
  });

  it('既読の前に頼んだ一覧が、既読のあとに届いても、未読に戻さない', async () => {
    let answer: (r: Response) => void = () => {};
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    render(tree({ children: polling }));
    await flush(NOTICE_POLL_MS);
    fireEvent.click(bell());
    fireEvent.click(screen.getByRole('button', { name: 'すべて既読にする' }));
    await flush();
    answer(Response.json(feed({ unread: 1 })));
    await flush();
    expect(bell()).toHaveAccessibleName('お知らせ');
  });
});

describe('開いた注文の既読', () => {
  function Viewer({ publicId }: { publicId: string }) {
    useReadOnView(publicId);
    return <NoticeBell />;
  }
  const other = notice({ id: 90, order: { public_id: 'B2222222' } });
  const two = feed({ unread: 2, items: [notice(), other], unread_messages: [{ public_id: 'K7M2Q9XD', count: 1 }, { public_id: 'B2222222', count: 1 }] });

  it('見えている状態で開くと、その注文の分だけを、一覧の最大の番号まで既読にする', async () => {
    const readAction = okRead(1);
    render(tree({ readAction, feed: two, children: <Viewer publicId="B2222222" /> }));
    await waitFor(() => expect(bell()).toHaveAccessibleName('お知らせ（未読 1 件）'));
    expect(readAction).toHaveBeenCalledExactlyOnceWith({ upToId: 91, publicId: 'B2222222' });
  });

  it('隠れたタブでは既読にせず、戻ったときに既読にする', async () => {
    act(() => setVisibility('hidden'));
    const readAction = okRead(1);
    render(tree({ readAction, feed: two, children: <Viewer publicId="K7M2Q9XD" /> }));
    expect(readAction).not.toHaveBeenCalled();
    act(() => setVisibility('visible'));
    await waitFor(() => expect(readAction).toHaveBeenCalledTimes(1));
  });

  it('その注文に未読が無ければ、呼ばない。失敗したら、次に届いたお知らせでやりなおす', async () => {
    const readAction = vi.fn<ReadAction>(async () => null);
    const view = render(tree({ readAction, feed: two, children: <Viewer publicId="C3333333" /> }));
    expect(readAction).not.toHaveBeenCalled();
    view.rerender(tree({ readAction, feed: two, children: <Viewer publicId="K7M2Q9XD" /> }));
    await waitFor(() => expect(readAction).toHaveBeenCalledTimes(1));
    view.rerender(tree({ readAction, feed: { ...two }, children: <Viewer publicId="K7M2Q9XD" /> }));
    await waitFor(() => expect(readAction).toHaveBeenCalledTimes(2));
  });
});
