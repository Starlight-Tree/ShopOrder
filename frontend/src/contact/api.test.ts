import { describe, expect, it } from 'vitest';
import { apiError, stubApi } from '../lib/shop/testing';
import { loadNotices, loadThread, performAssist, performRead, performSend, type Caller } from './api';
import { feed, message, notice, thread } from './testing';

const ID = 'K7M2Q9XD';
const CLIENT_ID = '0b9f8a52-1c1f-4a53-9a51-6f1f3b1e7c11';
const CUSTOMER: Caller = { side: 'customer', devUser: 'alice-1' };
const STORE: Caller = { side: 'store', staffToken: 'tok-1' };
const COURIER: Caller = { side: 'courier', staffToken: 'tok-2' };

describe('お知らせの取得と既読', () => {
  it('3 者は、それぞれの API を、自分の認証で呼ぶ', async () => {
    const { calls } = stubApi(() => ({ body: feed() }));
    for (const caller of [CUSTOMER, STORE, COURIER]) expect(await loadNotices(caller)).toEqual(feed());
    expect(calls.map((c) => c.path)).toEqual(['/api/notifications', '/api/staff/notifications', '/api/courier/notifications']);
    expect(calls.map((c) => [c.headers['X-Dev-User'], c.headers.Authorization])).toEqual([['alice-1', undefined], [undefined, 'Bearer tok-1'], [undefined, 'Bearer tok-2']]);
  });

  it('画面が使う項目だけを写す（応答に余計な項目があっても、ブラウザーへ渡さない）', async () => {
    const extra = { ...notice(), body: 'SECRET 本文', order: { ...notice().order, address: 'SECRET 住所' } };
    stubApi(() => ({ body: { ...feed({ items: [extra] }), user: 'SECRET' } }));
    const got = await loadNotices(CUSTOMER);
    expect(got).toEqual(feed());
    expect(JSON.stringify(got)).not.toContain('SECRET');
  });

  it.each([
    ['古い API（404）', apiError(404, 'not_found')],
    ['5xx', apiError(500, 'boom')],
    ['形が違う', { body: [] }],
  ])('読めないとき（%s）は null（画面のほかの部分は止めない）', async (_name, reply) => {
    stubApi(() => reply);
    expect(await loadNotices(STORE)).toBeNull();
  });

  it('既読: 番号と、注文の指定（あるときだけ）を送り、残りの未読を返す', async () => {
    const { calls } = stubApi(() => ({ body: { unread: 2 } }));
    expect(await performRead(CUSTOMER, { upToId: 91, publicId: ID })).toEqual({ unread: 2 });
    await performRead(COURIER, { upToId: 91 });
    expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
      ['POST', '/api/notifications/read', { up_to_id: 91, public_id: ID }],
      ['POST', '/api/courier/notifications/read', { up_to_id: 91 }],
    ]);
  });

  it.each([{ upToId: 0 }, { upToId: 1.5 }, { upToId: '91' }, { upToId: 91, publicId: '../x' }, null])('既読の入力の形が違えば、API を呼ばない（%j）', async (input) => {
    const { calls } = stubApi(() => ({ body: { unread: 0 } }));
    expect(await performRead(CUSTOMER, input as never)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe('連絡の取得', () => {
  it('3 者の API を呼び、時系列をそのままの順で返す', async () => {
    const { calls } = stubApi(() => ({ body: thread() }));
    for (const caller of [CUSTOMER, STORE, COURIER]) expect(await loadThread(caller, ID)).toEqual({ state: 'ok', data: thread() });
    expect(calls.map((c) => c.path)).toEqual([`/api/orders/${ID}/messages`, `/api/staff/orders/${ID}/messages`, `/api/courier/deliveries/${ID}/messages`]);
  });

  it('応答に余計な項目（だれが・理由・配達員の ID）があっても、写さない', async () => {
    const items = [{ type: 'event', status: 'assigned', at: '2026-12-26T05:45:00Z', actor: 'SECRET', courier_id: 7 }, { ...message(), staff_name: 'SECRET' }, { type: 'other', at: 'x' }];
    stubApi(() => ({ body: { ...thread(), items } }));
    const got = await loadThread(CUSTOMER, ID);
    expect(got).toEqual({ state: 'ok', data: thread({ items: [{ type: 'event', status: 'assigned', at: '2026-12-26T05:45:00Z' }, message()] }) });
  });

  it('404 は missing、401 は unauthorized、ほかは error', async () => {
    stubApi(() => apiError(404, 'not_found'));
    expect(await loadThread(STORE, ID)).toEqual({ state: 'missing' });
    stubApi(() => apiError(401, 'unauthorized'));
    expect(await loadThread(STORE, ID)).toEqual({ state: 'unauthorized' });
    stubApi(() => ({ body: { items: null } }));
    expect(await loadThread(STORE, ID)).toEqual({ state: 'error', unreachable: false });
  });
});

describe('連絡の送信', () => {
  it('前後の空白を除いて送る。改行は残す', async () => {
    const { calls } = stubApi(() => ({ status: 201, body: message() }));
    expect(await performSend(CUSTOMER, { publicId: ID, clientId: CLIENT_ID, body: ' 1 行目\n2 行目 ' })).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ method: 'POST', path: `/api/orders/${ID}/messages`, body: { client_id: CLIENT_ID, body: '1 行目\n2 行目' } });
  });

  it('200 文字は、絵文字でもコードポイントで数えて通す', async () => {
    const { calls } = stubApi(() => ({ status: 201, body: message() }));
    expect(await performSend(CUSTOMER, { publicId: ID, clientId: CLIENT_ID, body: '😀'.repeat(200) })).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['注文番号がパスになる', { publicId: '../cart' }],
    ['UUID でない', { clientId: 'x' }],
    ['空', { body: ' \n ' }],
    ['201 文字', { body: 'あ'.repeat(201) }],
    ['改行のほかの制御文字', { body: 'a\u0000b' }],
    ['文字列でない', { body: 5 }],
  ])('形の誤り（%s）は、API を呼ばずに断る', async (_name, over) => {
    const { calls } = stubApi(() => ({ status: 201, body: message() }));
    expect(await performSend(CUSTOMER, { publicId: ID, clientId: CLIENT_ID, body: 'x', ...over } as never)).toMatchObject({ ok: false, kind: 'invalid' });
    expect(calls).toHaveLength(0);
  });

  it('API の失敗は、固定の文にする。本文も API の文も入れない', async () => {
    stubApi(() => apiError(409, 'thread_closed', { message: 'SECRET' }));
    const result = await performSend(STORE, { publicId: ID, clientId: CLIENT_ID, body: '個人の連絡' });
    expect(result).toEqual({ ok: false, kind: 'conflict', message: 'この注文には、もう連絡を送れません。' });
  });
});

describe('AI の要約と返信案', () => {
  it('店の API を呼び、要約と返信案だけを返す', async () => {
    const { calls } = stubApi(() => ({ body: { summary: ['早めに届けてほしいそうです'], draft: 'ご連絡ありがとうございます', model: 'mock' } }));
    expect(await performAssist('tok-1', ID)).toEqual({ ok: true, assist: { summary: ['早めに届けてほしいそうです'], draft: 'ご連絡ありがとうございます' } });
    expect(calls[0]).toMatchObject({ method: 'POST', path: `/api/staff/orders/${ID}/messages/assist`, headers: { Authorization: 'Bearer tok-1' } });
  });

  it('注文番号の形が違えば、API を呼ばない。失敗は固定の文', async () => {
    const { calls } = stubApi(() => apiError(500, 'boom'));
    expect(await performAssist('tok-1', 'a/b')).toMatchObject({ ok: false, kind: 'invalid' });
    expect(calls).toHaveLength(0);
    expect(await performAssist('tok-1', ID)).toMatchObject({ ok: false, kind: 'error' });
  });
});
