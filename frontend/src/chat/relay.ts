// ブラウザー → 画面のサーバー → API の中継（POST /api/chat）。ブラウザーは API を直接呼ばない。
// 利用者は Cookie から決め、本文では受け取らない。応答の SSE は、そのまま流す。
import { API_BASE } from '../lib/server-api';
import type { ShopCtx } from '../lib/shop/types';
import { MAX_CONTENT_CHARS } from './errors';

const THREAD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 8_000;

export const isThreadId = (v: unknown): v is string => typeof v === 'string' && THREAD_ID.test(v);

const refuse = (status: number, code: string) => Response.json({ code }, { status, headers: { 'cache-control': 'no-store' } });

/** 別のサイトからの送信を断る。ブラウザーの POST には必ず Origin が付くので、無いものも断る */
export function isSameOrigin(headers: Headers): boolean {
  const origin = headers.get('origin');
  const host = headers.get('x-forwarded-host') ?? headers.get('host');
  if (!origin || !host || !URL.canParse(origin)) return false;
  return new URL(origin).host === host;
}

function parseBody(raw: string): { threadId: string; content: string } | null {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  const { thread_id: threadId, content } = (body ?? {}) as Record<string, unknown>;
  if (!isThreadId(threadId) || typeof content !== 'string') return null;
  const text = content.trim();
  return text && [...text].length <= MAX_CONTENT_CHARS ? { threadId, content: text } : null;
}

export async function relayChat(req: Request, ctx: ShopCtx): Promise<Response> {
  if (!isSameOrigin(req.headers)) return refuse(403, 'forbidden');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return refuse(413, 'invalid_input');
  const input = parseBody(await req.text());
  if (!input) return refuse(422, 'invalid_input');

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/chat/threads/${input.threadId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(ctx.devUser ? { 'X-Dev-User': ctx.devUser } : {}) },
      body: JSON.stringify({ content: input.content }),
      cache: 'no-store',
      signal: req.signal, // 「停止」や画面を閉じたら、API の側も止める
    });
  } catch {
    return refuse(502, 'unreachable');
  }
  if (!res.ok || !res.body) {
    const detail = ((await res.json().catch(() => null)) as { detail?: { code?: unknown } } | null)?.detail;
    return refuse(res.ok ? 502 : res.status, typeof detail?.code === 'string' ? detail.code : 'unknown');
  }
  const headers = new Headers({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform' });
  for (const name of ['x-vercel-ai-ui-message-stream', 'x-accel-buffering']) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(res.body, { status: 200, headers });
}
