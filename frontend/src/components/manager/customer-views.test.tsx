import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CustomersPage from '../../../app/manager/(console)/customers/page';
import CustomerViewLogPage from '../../../app/manager/(console)/customers/log/page';
import CustomerDetailPage from '../../../app/manager/(console)/customers/views/[viewId]/[customerId]/page';
import CustomerViewPage from '../../../app/manager/(console)/customers/views/[viewId]/page';
import type { OpenSegmentResult } from '../../lib/manager/customer-view-api';
import { CUSTOMER_ID, customerDetail, customers, customerView, VIEW_ID, viewLog } from '../../lib/manager/test-fixtures';
import { apiError, stubApi } from '../../lib/shop/testing';
import { staffUser } from '../../lib/staff/test-fixtures';
import { CustomerDetailPanel } from './CustomerDetailPanel';
import { CustomerViewPanel } from './CustomerViewPanel';
import { SegmentPicker, type OpenSegmentAction } from './SegmentPicker';
import { ViewLogPanel } from './ViewLogPanel';

const mocks = vi.hoisted(() => ({ requireManagerSession: vi.fn(), push: vi.fn(), links: [] as { href: string; prefetch?: unknown }[] }));
vi.mock('../../lib/manager/session', () => ({ requireManagerSession: mocks.requireManagerSession, readManagerToken: async () => 'tok' }));
vi.mock('../../lib/staff/session', () => ({ getStores: async () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/link', () => ({
  default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: boolean; children: React.ReactNode }) => {
    mocks.links.push({ href, prefetch });
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

beforeEach(() => {
  mocks.push.mockReset();
  mocks.links.length = 0;
  mocks.requireManagerSession.mockReset().mockResolvedValue({ token: 'tok', staff: staffUser({ role: 'manager', store_id: null }) });
});

const segments = () => customers().segments.map((s) => (s.segment === 'dormant' || s.segment === 'loyal' ? { ...s, customers: null, suppressed: true } : s));

describe('区分から顧客を見る', () => {
  const okAction = () => vi.fn<OpenSegmentAction>(async () => ({ ok: true, viewId: VIEW_ID }));
  const open = (name = '離れかけの一覧を見る') => fireEvent.click(screen.getByRole('button', { name }));

  it('人数を隠している区分は、押せない', () => {
    render(<SegmentPicker segments={segments()} action={okAction()} />);
    expect(screen.getByRole('button', { name: '休眠は開けません' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '常連は開けません' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '離れかけの一覧を見る' })).toBeEnabled();
    expect(screen.getAllByText('5 人未満')).toHaveLength(2);
  });

  it('理由を選ぶまで開けない。選んで開くと、区分と理由を渡し、一覧の画面へ進む', async () => {
    const action = okAction();
    render(<SegmentPicker segments={segments()} action={action} />);
    open();
    const form = screen.getByRole('group', { name: '「離れかけ」の 17 人を見る理由を選んでください' });
    expect(within(form).getAllByRole('radio')).toHaveLength(3);
    const submit = screen.getByRole('button', { name: '履歴に残して一覧を開く' });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByLabelText('商品の提案を考える'));
    fireEvent.click(submit);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith(`/manager/customers/views/${VIEW_ID}`));
    expect(action).toHaveBeenCalledExactlyOnceWith({ segment: 'at_risk', reason: 'suggestion' });
  });

  it('失敗したら、理由を出し、選んだ理由は残る。「やめる」で閉じ、別の区分を開くと選び直しになる', async () => {
    const failed: OpenSegmentResult = { ok: false, kind: 'conflict', message: 'この区分は、いま 5 人未満なので開けません。' };
    render(<SegmentPicker segments={segments()} action={vi.fn(async () => failed)} />);
    open();
    fireEvent.click(screen.getByLabelText('店の改善を考える'));
    fireEvent.click(screen.getByRole('button', { name: '履歴に残して一覧を開く' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('5 人未満なので開けません');
    expect(screen.getByLabelText('店の改善を考える')).toBeChecked();
    expect(mocks.push).not.toHaveBeenCalled();
    open('通いの一覧を見る');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('店の改善を考える')).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(screen.queryByRole('radio')).toBeNull();
  });
});

describe('顧客の一覧', () => {
  it('仮名 ID・最後の注文・回数・利用額・よく使う店。1 人を開くリンクは先読みしない', () => {
    render(<CustomerViewPanel view={customerView()} />);
    expect(screen.getByRole('heading', { name: '離れかけの顧客（23 人）' })).toBeInTheDocument();
    expect(screen.getByText(/選んだ理由: 商品の提案を考える/)).toBeInTheDocument();
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('7f3a-92c112/911 回9,060 ルミ居住区本店開く');
    expect(document.body).not.toHaveTextContent(CUSTOMER_ID); // 32 桁のままは見せない
    const people = mocks.links.filter((l) => l.href.startsWith(`/manager/customers/views/${VIEW_ID}/`));
    expect(people).toHaveLength(10);
    expect(people.every((l) => l.prefetch === false)).toBe(true);
    expect(people[0]!.href).toBe(`/manager/customers/views/${VIEW_ID}/${CUSTOMER_ID}`);
  });

  it('10 人ずつ進む・戻る', () => {
    const { rerender } = render(<CustomerViewPanel view={customerView()} />);
    expect(screen.getByText('23 人のうち 1〜10 人目')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '次の 10 人' })).toHaveAttribute('href', `/manager/customers/views/${VIEW_ID}?offset=10`);
    expect(screen.queryByRole('link', { name: /前の/ })).toBeNull();
    rerender(<CustomerViewPanel view={customerView({ offset: 10 })} />);
    expect(screen.getByRole('link', { name: '次の 3 人' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /を開く$/ })[0]).toHaveAttribute('href', expect.stringContaining('?offset=10'));
    rerender(<CustomerViewPanel view={customerView({ offset: 20, items: customerView().items.slice(0, 3) })} />);
    expect(screen.getByText('23 人のうち 21〜23 人目')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /次の/ })).toBeNull();
    expect(screen.getByRole('link', { name: '前の 10 人' })).toHaveAttribute('href', `/manager/customers/views/${VIEW_ID}?offset=10`);
  });
});

describe('1 人の顧客・操作履歴', () => {
  it('要点・注文の履歴・見た履歴', () => {
    render(<CustomerDetailPanel customer={customerDetail()} backHref="/back" />);
    expect(screen.getByRole('heading', { name: '顧客 7f3a-92c1' })).toBeInTheDocument();
    expect(screen.getByText(/この画面を開いたことは、操作履歴に残りました（理由: 商品の提案を考える）/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').slice(0, 5).map((li) => li.textContent)).toEqual([
      '区分離れかけ最後の注文が 15〜30 日前', '最後の注文12/917 日前', '注文の回数11 回直近 90 日', '利用額9,060 ルミ直近 90 日。送料込み', 'いちばん頼む品カフェラテ10 個',
    ]);
    const history = within(screen.getByRole('table', { name: '注文の履歴' })).getAllByRole('row')[1]!;
    expect(history).toHaveTextContent('12/9居住区本店宅配カフェラテ（M・ホット） × 1チーズケーキ × 11,100 ルミ');
    expect(within(screen.getByRole('table', { name: 'この顧客を見た履歴' })).getAllByRole('row')[1]).toHaveTextContent('12/26 14:12店長（全店）商品の提案を考える');
    expect(screen.getByRole('link', { name: '一覧へ戻る' })).toHaveAttribute('href', '/back');
  });

  it('注文の履歴がまだ集計されていなければ、空の表の代わりに 1 文を出す。ほかの欄は、そのまま出す', () => {
    render(<CustomerDetailPanel customer={customerDetail({ history: [], favorite_item: null })} backHref="/back" />);
    expect(screen.getByText('注文の履歴は、まだ集計されていません。')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: '注文の履歴' })).toBeNull();
    expect(screen.getByText('11 回')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'この顧客を見た履歴' })).toBeInTheDocument();
  });

  it('操作履歴: 一覧と 1 人を見分けられる。続きがあれば、前の記録へ進める', () => {
    const { rerender } = render(<ViewLogPanel log={viewLog()} />);
    expect(screen.getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual(['12/26 14:12店長（全店）顧客 7f3a-92c1商品の提案を考える', '12/26 14:11店長（全店）「離れかけ」の一覧商品の提案を考える']);
    expect(screen.queryByRole('link')).toBeNull();
    rerender(<ViewLogPanel log={viewLog({ next_before: 74 })} />);
    expect(screen.getByRole('link', { name: '前の記録を見る' })).toHaveAttribute('href', '/manager/customers/log?before=74');
    rerender(<ViewLogPanel log={viewLog({ items: [] })} />);
    expect(screen.getByText('まだ記録はありません。')).toBeInTheDocument();
  });
});

describe('個別の顧客の画面: 権限と、見られなくなったとき', () => {
  const none = Promise.resolve({});
  const PAGES = {
    顧客: () => CustomersPage({ searchParams: none }),
    一覧: () => CustomerViewPage({ params: Promise.resolve({ viewId: VIEW_ID }), searchParams: none }),
    '1 人': () => CustomerDetailPage({ params: Promise.resolve({ viewId: VIEW_ID, customerId: CUSTOMER_ID }), searchParams: none }),
    操作履歴: () => CustomerViewLogPage({ searchParams: none }),
  };
  type Name = keyof typeof PAGES;
  const names = Object.keys(PAGES) as Name[];

  it.each(names.flatMap((n) => [[n, 'staff', 1], [n, 'manager', 1], [n, 'courier', 1]] as const))('%s: %s（店 %i）は、API を呼ばずに断る', async (name, role, storeId) => {
    mocks.requireManagerSession.mockResolvedValue({ token: 'tok', staff: staffUser({ role, store_id: storeId }) });
    const { calls } = stubApi(() => ({ body: {} }));
    render(await PAGES[name]());
    expect(screen.getByRole('status')).toHaveTextContent(role === 'courier' ? '配達員のアカウントでは、分析は使えません' : '顧客の分析は、全店の店長だけが見られます');
    expect(calls).toHaveLength(0);
  });

  it('全店の店長: 1 人を開くと、API をちょうど 1 回だけ呼ぶ（操作履歴が 1 行だけ増える）', async () => {
    const { calls } = stubApi(() => ({ body: customerDetail() }));
    render(await PAGES['1 人']());
    expect(screen.getByRole('heading', { name: '顧客 7f3a-92c1' })).toBeInTheDocument();
    expect(calls.map((c) => c.path)).toEqual([`/api/analytics/customer-views/${VIEW_ID}/customers/${CUSTOMER_ID}`]);
  });

  it('顧客の画面に、操作履歴へのリンクと、区分から見る欄が出る', async () => {
    stubApi(() => ({ body: customers() }));
    render(await PAGES['顧客']());
    expect(screen.getByRole('link', { name: '操作履歴を見る' })).toHaveAttribute('href', '/manager/customers/log');
    expect(screen.getByRole('heading', { name: '区分から顧客を見る' })).toBeInTheDocument();
  });

  it.each([
    [apiError(409, 'view_expired'), '一覧を開いてから 60 分たったので、閉じました'],
    [apiError(409, 'segment_hidden'), 'この区分は、いま 5 人未満なので開けません'],
    [apiError(404, 'not_found'), '見つかりませんでした'],
  ])('見られなくなったら（%#）、区分へ戻って選び直す案内', async (reply, text) => {
    stubApi(() => reply);
    for (const name of ['一覧', '1 人'] as const) {
      const view = render(await PAGES[name]());
      expect(screen.getByRole('status')).toHaveTextContent(text);
      expect(screen.getByRole('link', { name: '区分へ戻る' })).toHaveAttribute('href', '/manager/customers');
      view.unmount();
    }
  });

  it('認証切れは、Cookie を消す経路へ。5xx は固定の文', async () => {
    stubApi(() => apiError(401, 'unauthorized'));
    await expect(PAGES['一覧']()).rejects.toThrow('REDIRECT:/manager/expired');
    stubApi(() => apiError(500, 'boom', { message: 'SECRET' }));
    render(await PAGES['操作履歴']());
    expect(screen.getByRole('alert')).toHaveTextContent('操作履歴を読み込めませんでした');
    expect(document.body).not.toHaveTextContent('SECRET');
  });
});
