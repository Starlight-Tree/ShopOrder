// 連絡とお知らせの Server Action（顧客・店・配達員）。入力の検査と API の呼び出しは api.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assistAction, sendMessageAction as sendAsStore } from '../../app/staff/(console)/orders/[publicId]/actions';
import { readNoticesAction as readAsStore } from '../../app/staff/(console)/actions';
import { readNoticesAction as readAsCourier, sendMessageAction as sendAsCourier } from '../../app/staff/courier/actions';
import { readNoticesAction as readAsCustomer, sendMessageAction as sendAsCustomer } from '../../app/shop-actions/contact';
import { apiError, stubApi } from '../lib/shop/testing';
import { STAFF_COOKIE } from '../lib/staff/cookie';
import { message } from './testing';

const mocks = vi.hoisted(() => ({ jar: new Map<string, string>(), set: vi.fn(), refresh: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (name: string) => (mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined), set: mocks.set }) }));
vi.mock('next/cache', () => ({ refresh: mocks.refresh, revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

const input = { publicId: 'K7M2Q9XD', clientId: '0b9f8a52-1c1f-4a53-9a51-6f1f3b1e7c11', body: 'いまどのあたりですか' };

beforeEach(() => {
  mocks.jar.clear();
  mocks.jar.set('shop_order_dev_user', 'alice-1');
  mocks.jar.set(STAFF_COOKIE, 'tok-1');
  mocks.set.mockReset();
  mocks.refresh.mockReset();
});

describe('連絡を送る', () => {
  it.each([
    ['顧客', sendAsCustomer, '/api/orders/K7M2Q9XD/messages'],
    ['店', sendAsStore, '/api/staff/orders/K7M2Q9XD/messages'],
    ['配達員', sendAsCourier, '/api/courier/deliveries/K7M2Q9XD/messages'],
  ])('%s: 自分の API へ送り、送れたら画面を新しくする。戻り値に本文を入れない', async (_name, action, path) => {
    const { calls } = stubApi(() => ({ status: 201, body: message() }));
    expect(await action(input)).toEqual({ ok: true });
    expect(calls.map((c) => c.path)).toEqual([path]);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    stubApi(() => apiError(429, 'too_many_messages'));
    expect(await action(input)).toMatchObject({ ok: false, message: expect.stringContaining('続けて送りすぎました') });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('スタッフ: Cookie が無ければログインへ。API が 401 なら、Cookie を消してログインへ', async () => {
    const { calls } = stubApi(() => apiError(401, 'unauthorized'));
    await expect(sendAsStore(input)).rejects.toThrow('REDIRECT:/staff/login');
    expect(mocks.set).toHaveBeenCalledWith(STAFF_COOKIE, '', expect.objectContaining({ maxAge: 0, path: '/staff' }));
    mocks.jar.delete(STAFF_COOKIE);
    await expect(sendAsCourier(input)).rejects.toThrow('REDIRECT:/staff/login');
    await expect(assistAction('K7M2Q9XD')).rejects.toThrow('REDIRECT:/staff/login');
    expect(calls).toHaveLength(1);
  });
});

describe('お知らせを既読にする', () => {
  it.each([
    ['顧客', readAsCustomer, '/api/notifications/read'],
    ['店', readAsStore, '/api/staff/notifications/read'],
    ['配達員', readAsCourier, '/api/courier/notifications/read'],
  ])('%s: 残りの未読を返す。失敗は null（自動でも呼ばれるので、画面を移さない）', async (_name, action, path) => {
    const { calls } = stubApi(() => ({ body: { unread: 1 } }));
    expect(await action({ upToId: 91 })).toEqual({ unread: 1 });
    expect(calls.map((c) => c.path)).toEqual([path]);
    stubApi(() => apiError(401, 'unauthorized'));
    expect(await action({ upToId: 91 })).toBeNull();
  });

  it('スタッフの Cookie が無ければ、API を呼ばない', async () => {
    mocks.jar.delete(STAFF_COOKIE);
    const { calls } = stubApi(() => ({ body: { unread: 1 } }));
    expect(await readAsStore({ upToId: 91 })).toBeNull();
    expect(await readAsCourier({ upToId: 91 })).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
