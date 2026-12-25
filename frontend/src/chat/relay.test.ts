import { describe, expect, it, vi } from 'vitest';
import { isSameOrigin, relayChat } from './relay';

const THREAD = '0b9f8a52-1c1f-4a53-9a51-6f1f3b1e7c11';
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://shop.test/api/chat', {
    method: 'POST',
    headers: { host: 'shop.test', origin: 'http://shop.test', 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const upstream = (reply: () => Response | Promise<Response>) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => reply());
const sse = () => new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1', 'set-cookie': 'a=b' } });

describe('チャットの中継（POST /api/chat）', () => {
  it('利用者は Cookie から取った名前だけを渡し、応答をそのまま流す。API のほかのヘッダーは通さない', async () => {
    const api = upstream(sse);
    const res = await relayChat(post({ thread_id: THREAD, content: '  ラテをください ', user_id: 9 }), { devUser: 'alice-1' });
    const [url, init] = api.mock.calls[0]!;
    expect(String(url)).toMatch(new RegExp(`/api/chat/threads/${THREAD}/messages$`));
    expect(init?.headers).toMatchObject({ 'X-Dev-User': 'alice-1' });
    expect(init?.body).toBe(JSON.stringify({ content: 'ラテをください' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-vercel-ai-ui-message-stream')).toBe('v1');
    expect(res.headers.get('cache-control')).toContain('no-transform');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await res.text()).toBe('data: [DONE]\n\n');
  });

  it.each([
    ['別のサイト', { origin: 'http://evil.test' }],
    ['Origin が無い', { origin: '' }],
    ['読めない Origin', { origin: 'null' }],
  ])('%s からの送信は、API を呼ばずに 403', async (_name, headers) => {
    const api = upstream(sse);
    const res = await relayChat(post({ thread_id: THREAD, content: 'x' }, headers), {});
    expect(res.status).toBe(403);
    expect(api).not.toHaveBeenCalled();
  });

  it('前段のプロキシがあるときは、X-Forwarded-Host と比べる', () => {
    expect(isSameOrigin(new Headers({ origin: 'https://shop.example', host: 'web:3000', 'x-forwarded-host': 'shop.example' }))).toBe(true);
    expect(isSameOrigin(new Headers({ origin: 'https://web:3000', host: 'web:3000', 'x-forwarded-host': 'shop.example' }))).toBe(false);
  });

  it.each([
    ['JSON でない', '{'],
    ['会話の ID がパスになる', { thread_id: '../../staff/orders', content: 'x' }],
    ['空', { thread_id: THREAD, content: '  ' }],
    ['501 文字', { thread_id: THREAD, content: 'あ'.repeat(501) }],
    ['null', 'null'],
  ])('形の誤り（%s）は、API を呼ばずに 422', async (_name, body) => {
    const api = upstream(sse);
    expect((await relayChat(post(body), {})).status).toBe(422);
    expect(api).not.toHaveBeenCalled();
  });

  it('API の失敗は code だけを返す（API の文・接続先は出さない）', async () => {
    upstream(() => Response.json({ detail: { code: 'chat_busy', message: '内部の文' } }, { status: 409 }));
    const busy = await relayChat(post({ thread_id: THREAD, content: 'x' }), {});
    expect([busy.status, await busy.json()]).toEqual([409, { code: 'chat_busy' }]);

    upstream(() => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:8400')));
    const down = await relayChat(post({ thread_id: THREAD, content: 'x' }), {});
    expect([down.status, await down.json()]).toEqual([502, { code: 'unreachable' }]);
  });
});
