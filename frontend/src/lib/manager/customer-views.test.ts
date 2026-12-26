import { describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../server-api';
import type { StaffApi } from '../staff/loaders';
import { loadCustomerDetail, loadCustomerView, loadCustomerViewLog, performOpenSegment } from './customer-view-api';
import { canOpenSegment, parseCursor, shortCustomerId, viewHref } from './customer-views';
import { CUSTOMER_ID, customerDetail, customerView, VIEW_ID, viewLog } from './test-fixtures';

const api = (result: ApiResult<unknown>) => vi.fn(async () => result) as unknown as StaffApi & ReturnType<typeof vi.fn>;
const ok = (data: unknown, status = 200): ApiResult<unknown> => ({ ok: true, status, data });
const ng = (status: number, code: string): ApiResult<unknown> => ({ ok: false, status, error: { code, message: 'SECRET' } });

describe('個別の顧客の、画面に依らない部分', () => {
  it('開けるのは、人数が出ている 1 人以上の区分だけ', () => {
    expect(canOpenSegment({ customers: 23, suppressed: false })).toBe(true);
    expect(canOpenSegment({ customers: null, suppressed: true })).toBe(false);
    expect(canOpenSegment({ customers: 0, suppressed: false })).toBe(false);
  });

  it('仮名 ID は先頭の 8 桁を 4 桁ずつ。ページの番号は、数字だけを通す', () => {
    expect(shortCustomerId(CUSTOMER_ID)).toBe('7f3a-92c1');
    expect([parseCursor('10'), parseCursor('-1'), parseCursor('1e3'), parseCursor(undefined), parseCursor(['1'])]).toEqual([10, null, null, null, null]);
    expect([viewHref('v'), viewHref('v', 10)]).toEqual(['/manager/customers/views/v', '/manager/customers/views/v?offset=10']);
  });
});

describe('区分の一覧を開く', () => {
  it('区分と理由を送り、一覧の ID を返す', async () => {
    const call = api(ok(customerView(), 201));
    expect(await performOpenSegment('tok', { segment: 'at_risk', reason: 'suggestion' }, call)).toEqual({ ok: true, viewId: VIEW_ID });
    expect(call).toHaveBeenCalledExactlyOnceWith('/api/analytics/customer-views', { method: 'POST', body: { segment: 'at_risk', reason: 'suggestion' }, staffToken: 'tok' });
  });

  it.each([{ segment: 'at_risk', reason: '' }, { segment: 'at_risk', reason: 'curious' }, { segment: 'toString', reason: 'suggestion' }, null])('決まった区分と理由でなければ、API を呼ばない（%j）', async (input) => {
    const call = api(ok(customerView(), 201));
    expect(await performOpenSegment('tok', input as never, call)).toMatchObject({ ok: false, kind: 'invalid' });
    expect(call).not.toHaveBeenCalled();
  });

  it('409 segment_hidden は、別の区分を選ぶ案内。ほかの失敗も固定の文', async () => {
    const run = (r: ApiResult<unknown>) => performOpenSegment('tok', { segment: 'at_risk', reason: 'inquiry' }, api(r));
    expect(await run(ng(409, 'segment_hidden'))).toEqual({ ok: false, kind: 'conflict', message: 'この区分は、いま 5 人未満なので開けません。別の区分を選んでください。' });
    const results = await Promise.all([run(ng(401, 'x')), run(ng(403, 'x')), run(ng(0, 'unreachable')), run(ng(500, 'x')), run(ok({ id: '../x' }, 201))]);
    expect(results.map((r) => !r.ok && r.kind)).toEqual(['unauthorized', 'forbidden', 'unreachable', 'error', 'error']);
    expect(JSON.stringify(results)).not.toContain('SECRET');
  });
});

describe('一覧・1 人・操作履歴の取得', () => {
  it('一覧は offset、1 人は一覧の ID と仮名 ID、操作履歴は before で読む', async () => {
    const list = api(ok(customerView()));
    expect(await loadCustomerView('tok', VIEW_ID, 10, list)).toEqual({ state: 'ok', data: customerView() });
    expect(list).toHaveBeenCalledWith(`/api/analytics/customer-views/${VIEW_ID}?offset=10`, { staffToken: 'tok' });
    const one = api(ok(customerDetail()));
    await loadCustomerDetail('tok', VIEW_ID, CUSTOMER_ID, one);
    expect(one).toHaveBeenCalledExactlyOnceWith(`/api/analytics/customer-views/${VIEW_ID}/customers/${CUSTOMER_ID}`, { staffToken: 'tok' });
    const log = api(ok(viewLog()));
    await loadCustomerViewLog('tok', null, log);
    await loadCustomerViewLog('tok', 74, log);
    expect(log.mock.calls.map(([path]) => path)).toEqual(['/api/analytics/customer-view-log', '/api/analytics/customer-view-log?before=74']);
  });

  it('ID の形が違えば、API を呼ばずに「見つからない」', async () => {
    const call = api(ok(null));
    expect(await loadCustomerView('tok', '../x', 0, call)).toEqual({ state: 'missing' });
    expect(await loadCustomerDetail('tok', VIEW_ID, 'users', call)).toEqual({ state: 'missing' });
    expect(call).not.toHaveBeenCalled();
  });

  it('期限切れ・隠れた区分・404 を、ほかの失敗と分ける', async () => {
    const run = async (r: ApiResult<unknown>) => (await loadCustomerView('tok', VIEW_ID, 0, api(r))).state;
    expect(await Promise.all([run(ng(409, 'view_expired')), run(ng(409, 'segment_hidden')), run(ng(404, 'not_found')), run(ng(401, 'x')), run(ng(403, 'x')), run(ng(500, 'x'))])).toEqual([
      'expired', 'hidden', 'missing', 'unauthorized', 'forbidden', 'error',
    ]);
  });
});
