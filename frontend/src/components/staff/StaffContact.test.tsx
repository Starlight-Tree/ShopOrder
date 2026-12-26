import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closedThread, feed, thread } from '../../contact/testing';
import { NoticeProvider } from '../../contact/NoticeProvider';
import type { AssistAction, SendAction } from '../../contact/types';
import { dispatchOrder } from '../../lib/staff/dispatch-fixtures';
import { NOW, order } from '../../lib/staff/test-fixtures';
import { DispatchCard } from './dispatch/DispatchCard';
import { OrderCard } from './OrderCard';
import { StaffContact } from './StaffContact';

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/staff' }));

const DRAFT = 'ご連絡ありがとうございます。いま、配達員の集荷を待っています';
const okSend = () => vi.fn<SendAction>(async () => ({ ok: true }));
const okAssist = (draft: string | null = DRAFT, summary = ['早めに届けてほしいそうです']) => vi.fn<AssistAction>(async () => ({ ok: true, assist: { summary, draft } }));
type Over = Partial<Parameters<typeof StaffContact>[0]>;
const view = (over: Over = {}) =>
  render(
    <StaffContact publicId="K7M2Q9XD" fulfillment="delivery" thread={thread()} timeZone="Asia/Tokyo" sendAction={okSend()} assistAction={okAssist()} {...over}>
      <p>注文のカード</p>
    </StaffContact>,
  );
const ask = () => fireEvent.click(screen.getByRole('button', { name: '要約と返信案を作る' }));
const box = () => screen.getByLabelText('連絡の文');

beforeEach(() => {
  nav.refresh.mockClear();
});

describe('店の連絡の画面', () => {
  it('見出し・届く先・注文のカード・時系列。AI は、押すまで動かない', () => {
    const assistAction = okAssist();
    view({ assistAction });
    expect(screen.getByRole('heading', { name: 'お客さま・配達員との連絡' })).toBeInTheDocument();
    expect(screen.getByText('お客さまと、担当の配達員に届きます。')).toBeInTheDocument();
    expect(screen.getByText('注文のカード')).toBeInTheDocument();
    expect(screen.getByText('模擬')).toBeInTheDocument();
    expect(assistAction).not.toHaveBeenCalled();
  });

  it('要約と返信案: 「下の欄に入れる」で入るだけで、送るのは人が押したとき。送ると、返信案は片付く', async () => {
    const sendAction = okSend();
    const assistAction = okAssist();
    view({ sendAction, assistAction });
    ask();
    expect(await screen.findByText('早めに届けてほしいそうです')).toBeInTheDocument();
    expect(assistAction).toHaveBeenCalledExactlyOnceWith('K7M2Q9XD');
    expect(screen.getAllByText('模擬')).toHaveLength(2); // 要約と返信案の両方に印
    expect(screen.getByText('AI は送りません。読んで直してから、「送る」を押してください。')).toBeInTheDocument();
    expect(box()).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: '下の欄に入れる' }));
    expect(box()).toHaveValue(DRAFT);
    expect(sendAction).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '送る' }));
    await waitFor(() => expect(sendAction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('AI の返信案')).toBeNull());
    expect(screen.getByText('早めに届けてほしいそうです')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '作り直す' })).toBeInTheDocument();
  });

  it('連絡がまだ無い・返事が要らないときの文', async () => {
    const first = view({ assistAction: okAssist(null, []) });
    ask();
    expect(await screen.findByText('まだ連絡がありません。')).toBeInTheDocument();
    first.unmount();
    view({ assistAction: okAssist(null) });
    ask();
    expect(await screen.findByText(/返信案はありません/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '下の欄に入れる' })).toBeNull();
  });

  it('AI の失敗: 理由を出し、書きかけの文は残る', async () => {
    view({ assistAction: vi.fn(async () => ({ ok: false as const, kind: 'error' as const, message: 'うまくいきませんでした。' })) });
    fireEvent.change(box(), { target: { value: '書きかけ' } });
    ask();
    expect(await screen.findByRole('alert')).toHaveTextContent('うまくいきませんでした');
    expect(box()).toHaveValue('書きかけ');
  });

  it('終わった注文では、AI の欄も入力欄も出さない', () => {
    view({ thread: closedThread() });
    expect(screen.queryByText(/AI の要約/)).toBeNull();
    expect(screen.queryByLabelText('連絡の文')).toBeNull();
  });
});

describe('注文のカードの「連絡」', () => {
  const card = () => screen.getByRole('article', { name: '受け取り番号 12' });
  const withNotices = (children: React.ReactNode) =>
    render(
      <NoticeProvider side="store" feed={feed({ unread_messages: [{ public_id: 'K7M2Q9XD', count: 2 }] })} timeZone="Asia/Tokyo" readAction={vi.fn(async () => null)}>
        <ul>{children}</ul>
      </NoticeProvider>,
    );

  it('調理ボード: 未読の数つきで、連絡の画面へ進む', () => {
    withNotices(<OrderCard order={order()} now={NOW} busy={false} onAct={async () => true} />);
    expect(within(card()).getByRole('link', { name: '連絡（未読 2 件）' })).toHaveAttribute('href', '/staff/orders/K7M2Q9XD');
  });

  it('配車ボード: 操作の無い注文にも「連絡」が出る。ほかの注文の未読は出さない', () => {
    withNotices(
      <DispatchCard
        order={dispatchOrder({ public_id: 'B2222222', status: 'delivering', allowed_actions: [], suggestion: null })}
        couriers={[]} provider="inhouse" now={NOW} utcOffsetHours={9} showStore={false} busy={false}
        onAssign={async () => true} onRedeliver={async () => true} onMockAdvance={async () => true} onCancel={async () => true}
      />,
    );
    expect(within(card()).getByRole('link', { name: '連絡' })).toHaveAttribute('href', '/staff/orders/B2222222');
  });
});
