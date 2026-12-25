// 配達員の画面の、サーバー側の取得。fetch は apiRequest を通す（テストでは api を差し替える）。
// 失敗は例外にせず、画面が分けて扱える形（認証切れ・権限なし・その他）で返す（loaders.ts の Loaded と同じ）。
import { apiRequest } from '../server-api';
import type { CourierDelivery } from './delivery-types';
import { toLoaded, type Loaded, type StaffApi } from './loaders';

/** 自分の担当（GET /api/courier/deliveries。assigned / picked_up / delivering。枠の開始が早い順） */
export async function loadCourierDeliveries(token: string, api: StaffApi = apiRequest): Promise<Loaded<CourierDelivery[]>> {
  const loaded = toLoaded(await api<CourierDelivery[]>('/api/courier/deliveries', { staffToken: token }));
  return loaded.state === 'ok' && !Array.isArray(loaded.data) ? { state: 'error', unreachable: false } : loaded;
}
