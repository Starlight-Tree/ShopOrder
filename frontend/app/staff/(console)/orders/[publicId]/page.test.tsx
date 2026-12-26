import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closedThread, message, thread } from '../../../../../src/contact/testing';
import { apiError, stubApi, type StubReply } from '../../../../../src/lib/shop/testing';
import { dispatchOrder } from '../../../../../src/lib/staff/dispatch-fixtures';
import { order, staffUser } from '../../../../../src/lib/staff/test-fixtures';
import StaffContactPage from './page';

const mocks = vi.hoisted(() => ({ requireStaff: vi.fn(), router: { refresh: vi.fn() } }));
vi.mock('../../../../../src/lib/staff/session', () => ({ requireStaff: mocks.requireStaff }));
vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  usePathname: () => '/staff/orders/K7M2Q9XD',
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock('./actions', () => ({ sendMessageAction: vi.fn(), assistAction: vi.fn() }));

const MESSAGES = '/api/staff/orders/K7M2Q9XD/messages';
const page = (publicId = 'K7M2Q9XD') => StaffContactPage({ params: Promise.resolve({ publicId }) });
/** 調理ボードの一覧・配車ボードの一覧・連絡 */
const api = (over: { orders?: unknown[]; dispatch?: unknown[]; messages?: StubReply } = {}) =>
  stubApi((r) => {
    if (r.path === MESSAGES) return over.messages ?? { body: thread() };
    if (r.path.startsWith('/api/staff/orders?')) return { body: over.orders ?? [] };
    if (r.path.startsWith('/api/staff/deliveries?')) return { body: { provider: 'mock', couriers: [], orders: over.dispatch ?? [] } };
    return undefined;
  });

beforeEach(() => {
  mocks.requireStaff.mockReset().mockResolvedValue({ token: 'tok', staff: staffUser() });
});

describe('店の連絡の画面（/staff/orders/[publicId]）', () => {
  it('調理ボードの注文: 受け取り番号・品・経過と連絡。戻る先はボード', async () => {
    const { calls } = api({ orders: [order()] });
    render(await page());
    expect(screen.getByRole('heading', { name: '受け取り番号 12 の連絡' })).toBeInTheDocument();
    expect(screen.getByText('オアシスブレンド')).toBeInTheDocument();
    expect(screen.getByText('経過')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'お客さまとの連絡' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ボードへ戻る' })).toHaveAttribute('href', '/staff');
    expect(calls.every((c) => c.headers.Authorization === 'Bearer tok')).toBe(true);
    expect(calls.some((c) => c.path.startsWith('/api/staff/deliveries'))).toBe(false); // 見つかれば、配車ボードは読まない
  });

  it('配達の途中の注文は、配車ボードから探す: 枠・配達員。戻る先は配車', async () => {
    api({ dispatch: [dispatchOrder({ status: 'delivering', delivery: { status: 'delivering', courier: { id: 7, name: 'ナディア' } } })] });
    render(await page());
    expect(screen.getByRole('heading', { name: '受け取り番号 12 の連絡' })).toBeInTheDocument();
    expect(screen.getByText('ナディア')).toBeInTheDocument();
    expect(screen.getByText('配達中')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'お客さま・配達員との連絡' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '配車へ戻る' })).toHaveAttribute('href', '/staff/dispatch');
  });

  it('終わった注文（ボードに無い）でも、連絡は読める。宅配かどうかは、時系列から見分ける', async () => {
    api({ messages: { body: closedThread({ items: [{ type: 'event', status: 'delivered', at: '2026-12-26T06:16:00Z' }, message()] }) } });
    render(await page());
    expect(screen.getByRole('heading', { name: '注文番号 K7M2Q9XD の連絡' })).toBeInTheDocument();
    expect(screen.getByText('お届けが済んだので、連絡は送れません')).toBeInTheDocument();
  });

  it('他店・無い注文（404）と、形の違う番号は、見つからないと出す。形が違えば API を呼ばない', async () => {
    api({ messages: apiError(404, 'not_found') });
    const first = render(await page());
    expect(screen.getByRole('alert')).toHaveTextContent('注文が見つかりません');
    first.unmount();
    const { calls } = api();
    render(await page('..'));
    expect(screen.getByRole('alert')).toHaveTextContent('注文が見つかりません');
    expect(calls).toHaveLength(0);
  });

  it('配達員は配達員の画面へ、認証切れは Cookie を消す経路へ', async () => {
    api({ messages: apiError(401, 'unauthorized') });
    await expect(page()).rejects.toThrow('REDIRECT:/staff/expired');
    mocks.requireStaff.mockResolvedValue({ token: 'tok', staff: staffUser({ role: 'courier' }) });
    await expect(page()).rejects.toThrow('REDIRECT:/staff/courier');
  });

  it('自動の更新で API に聞けなくても、書きかけの連絡と前の画面を残す', async () => {
    api({ orders: [order()] });
    const view = render(await page());
    fireEvent.change(screen.getByLabelText('連絡の文'), { target: { value: '書きかけ' } });
    mocks.requireStaff.mockResolvedValue(null);
    view.rerender(await page());
    expect(screen.getByRole('alert')).toHaveTextContent('API に接続できません');
    expect(screen.getByLabelText('連絡の文')).toHaveValue('書きかけ');
  });
});
