import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MANAGER_COOKIE } from '../../../../src/lib/manager/cookie';
import { VIEW_ID } from '../../../../src/lib/manager/test-fixtures';
import { apiError, stubApi } from '../../../../src/lib/shop/testing';
import { openSegmentAction } from './actions';

const mocks = vi.hoisted(() => ({ token: 'tok' as string | undefined, set: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => (mocks.token ? { value: mocks.token } : undefined), set: mocks.set }) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

const input = { segment: 'at_risk', reason: 'suggestion' };

beforeEach(() => {
  mocks.token = 'tok';
  mocks.set.mockReset();
});

describe('openSegmentAction（Server Action）', () => {
  it('店長の Cookie のトークンで開き、一覧の ID を返す', async () => {
    const { calls } = stubApi(() => ({ status: 201, body: { id: VIEW_ID } }));
    expect(await openSegmentAction(input)).toEqual({ ok: true, viewId: VIEW_ID });
    expect(calls[0]).toMatchObject({ path: '/api/analytics/customer-views', body: input, headers: { Authorization: 'Bearer tok' } });
  });

  it('Cookie が無ければログインへ。API が 401 なら、/manager の Cookie を消してログインへ', async () => {
    const { calls } = stubApi(() => apiError(401, 'unauthorized'));
    await expect(openSegmentAction(input)).rejects.toThrow('REDIRECT:/manager/login');
    expect(mocks.set).toHaveBeenCalledWith(MANAGER_COOKIE, '', expect.objectContaining({ maxAge: 0, path: '/manager' }));
    mocks.token = undefined;
    await expect(openSegmentAction(input)).rejects.toThrow('REDIRECT:/manager/login');
    expect(calls).toHaveLength(1);
  });
});
