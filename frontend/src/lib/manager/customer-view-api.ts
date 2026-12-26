// 店長の「個別の顧客」の API: 区分と理由を選んで開く → 一覧 → 1 人 → 操作履歴。全店の店長だけ（API が毎回確かめる）。
// 一覧を開いたとき（POST）と 1 人を開いたとき（GET）に、API が操作履歴を 1 行ずつ足す。
import { apiRequest, type ApiResult } from '../server-api';
import { toLoaded, type Loaded, type StaffApi } from '../staff/loaders';
import type { FailureKind } from '../staff/types';
import { isUuid } from '../uuid';
import { isCustomerId, SEGMENT_NOTES, VIEW_REASONS } from './customer-views';
import { MGMSG } from './messages';
import type { CustomerDetail, CustomerView, CustomerViewLog } from './types';

export type OpenSegmentInput = { segment: string; reason: string };
export type OpenSegmentResult = { ok: true; viewId: string } | { ok: false; kind: FailureKind; message: string };

/** 理由を選んで、区分の一覧を開く（POST /api/analytics/customer-views）。入力はブラウザーから来るので、決まった値だけを通す */
export async function performOpenSegment(token: string, input: OpenSegmentInput, api: StaffApi = apiRequest): Promise<OpenSegmentResult> {
  const { segment, reason } = input ?? {};
  if (typeof segment !== 'string' || !Object.hasOwn(SEGMENT_NOTES, segment)) return { ok: false, kind: 'invalid', message: MGMSG.generic };
  if (typeof reason !== 'string' || !Object.hasOwn(VIEW_REASONS, reason)) return { ok: false, kind: 'invalid', message: MGMSG.reasonRequired };
  const res = await api<{ id?: unknown }>('/api/analytics/customer-views', { method: 'POST', body: { segment, reason }, staffToken: token });
  if (res.ok) return isUuid(res.data?.id) ? { ok: true, viewId: res.data.id } : { ok: false, kind: 'error', message: MGMSG.generic };
  if (res.status === 0) return { ok: false, kind: 'unreachable', message: MGMSG.unreachable };
  if (res.status === 401) return { ok: false, kind: 'unauthorized', message: MGMSG.generic };
  if (res.status === 403) return { ok: false, kind: 'forbidden', message: MGMSG.forbidden };
  if (res.error.code === 'segment_hidden') return { ok: false, kind: 'conflict', message: `${MGMSG.segmentHidden}。別の区分を選んでください。` };
  return { ok: false, kind: 'error', message: MGMSG.generic };
}

/** expired = 開いて 60 分を過ぎた / hidden = 人数を隠す区分になった / missing = 自分が開いた一覧ではない・その区分にいない顧客 */
export type ViewLoaded<T> = Loaded<T> | { state: 'expired' } | { state: 'hidden' } | { state: 'missing' };

function toViewLoaded<T>(res: ApiResult<T>): ViewLoaded<T> {
  if (res.ok) return { state: 'ok', data: res.data };
  if (res.error.code === 'view_expired') return { state: 'expired' };
  if (res.error.code === 'segment_hidden') return { state: 'hidden' };
  if (res.status === 404) return { state: 'missing' };
  return toLoaded(res);
}

export async function loadCustomerView(token: string, viewId: string, offset: number, api: StaffApi = apiRequest): Promise<ViewLoaded<CustomerView>> {
  if (!isUuid(viewId)) return { state: 'missing' };
  return toViewLoaded(await api<CustomerView>(`/api/analytics/customer-views/${viewId}?offset=${offset}`, { staffToken: token }));
}

/** 1 人を開く。呼ぶたびに、操作履歴が 1 行増える */
export async function loadCustomerDetail(token: string, viewId: string, customerId: string, api: StaffApi = apiRequest): Promise<ViewLoaded<CustomerDetail>> {
  if (!isUuid(viewId) || !isCustomerId(customerId)) return { state: 'missing' };
  return toViewLoaded(await api<CustomerDetail>(`/api/analytics/customer-views/${viewId}/customers/${customerId}`, { staffToken: token }));
}

export const loadCustomerViewLog = async (token: string, before: number | null, api: StaffApi = apiRequest): Promise<Loaded<CustomerViewLog>> =>
  toLoaded(await api<CustomerViewLog>(`/api/analytics/customer-view-log${before === null ? '' : `?before=${before}`}`, { staffToken: token }));
