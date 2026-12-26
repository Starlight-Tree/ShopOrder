import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NoticeProvider } from '../../contact/NoticeProvider';
import { feed, notice, thread } from '../../contact/testing';
import type { ReadAction } from '../../contact/types';
import { delivery, NOW } from '../../lib/staff/courier-test-fixtures';
import { CourierBoard } from './CourierBoard';

const nav = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/staff/courier' }));

const A = delivery();
const B = delivery({ public_id: 'B2222222', pickup_no: 15 });
const notices = feed({ unread: 2, items: [notice(), notice({ id: 90, order: { public_id: 'B2222222' } })], unread_messages: [{ public_id: 'K7M2Q9XD', count: 1 }, { public_id: 'B2222222', count: 1 }] });

type Contact = Parameters<typeof CourierBoard>[0]['contact'];
const readAction = vi.fn<ReadAction>();
const tree = (contact: Contact, deliveries: Parameters<typeof CourierBoard>[0]['deliveries'] = [A, B]) => (
  <NoticeProvider side="courier" feed={notices} timeZone="Asia/Tokyo" readAction={readAction}>
    <CourierBoard deliveries={deliveries} now={NOW} offsetHours={9} contact={contact} timeZone="Asia/Tokyo" onAct={vi.fn(async () => ({ ok: true as const, message: '' }))} onSend={vi.fn(async () => ({ ok: true as const }))} />
  </NoticeProvider>
);
const GONE = 'この配達は担当を外れたか、終わりました。';
const card = (no: number) => within(screen.getByRole('article', { name: `受け取り番号 ${no}` }));

beforeEach(() => {
  nav.replace.mockClear();
  readAction.mockReset().mockResolvedValue({ unread: 1 });
});

describe('配達のカードの連絡', () => {
  it('閉じているとき: 未読の数つきのボタン。押すと、その 1 件を URL（?contact=）で開く。開くまで既読にしない', () => {
    render(tree(null));
    const button = card(12).getByRole('button', { name: 'お客さま・店との連絡（未読 1 件）' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(nav.replace).toHaveBeenCalledWith('/staff/courier?contact=K7M2Q9XD', { scroll: false });
    expect(readAction).not.toHaveBeenCalled();
  });

  it('開いているとき: その 1 件だけに欄を出し、その注文だけを既読にする。もう一度押すと閉じる', async () => {
    render(tree({ publicId: 'B2222222', thread: thread(), gone: false }));
    expect(card(12).queryByLabelText('連絡の文')).toBeNull();
    expect(card(15).getByLabelText('連絡の文')).toBeInTheDocument();
    expect(card(15).getByText('お客さまと、居住区本店に届きます。止まってから操作してください。')).toBeInTheDocument();
    await vi.waitFor(() => expect(readAction).toHaveBeenCalledExactlyOnceWith({ upToId: 91, publicId: 'B2222222' }));
    fireEvent.click(card(15).getByRole('button', { name: '連絡を閉じる' }));
    expect(nav.replace).toHaveBeenCalledWith('/staff/courier', { scroll: false });
  });

  it('自動の更新が失敗しても（一覧も連絡も null）、書きかけの文と時系列が残る', () => {
    const view = render(tree({ publicId: 'K7M2Q9XD', thread: thread(), gone: false }));
    fireEvent.change(screen.getByLabelText('連絡の文'), { target: { value: '書きかけ' } });
    view.rerender(tree({ publicId: 'K7M2Q9XD', thread: null, gone: false }, null));
    expect(screen.getByLabelText('連絡の文')).toHaveValue('書きかけ');
    expect(screen.getByText('少し早めに届けてもらえますか')).toBeInTheDocument();
    expect(screen.queryByText(GONE)).toBeNull(); // 接続の失敗を、担当を外れたとは言わない
  });

  it('担当を外れた・終わった配達のお知らせから来たとき: その旨を出し、その注文のお知らせだけを既読にする。閉じられる', async () => {
    render(tree({ publicId: 'B2222222', thread: null, gone: true }, [A]));
    expect(screen.getByText(GONE)).toBeInTheDocument();
    expect(card(12).getByRole('button', { name: /^お客さま・店との連絡/ })).toBeInTheDocument(); // ほかの配達は、そのまま出す
    await vi.waitFor(() => expect(readAction).toHaveBeenCalledExactlyOnceWith({ upToId: 91, publicId: 'B2222222' }));
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(nav.replace).toHaveBeenCalledWith('/staff/courier', { scroll: false });
  });
});
