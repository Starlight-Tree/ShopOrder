// 店の連絡の画面に添える、注文 1 件の要点。
import type { StaffOrder } from '../contract';
import { apiRequest } from '../server-api';
import type { DispatchOrder, StaffDelivery } from './delivery-types';
import { deliveryOf } from './dispatch';
import { loadDispatchBoard } from './dispatch-loaders';
import { loadOrders, type StaffApi } from './loaders';

export type StaffOrderBrief = Pick<DispatchOrder, 'pickup_no' | 'status' | 'items'> & { delivery: StaffDelivery | null };

const brief = (o: Pick<StaffOrder | DispatchOrder, 'pickup_no' | 'status' | 'items'>, delivery: StaffDelivery | null): StaffOrderBrief => ({
  pickup_no: o.pickup_no,
  status: o.status,
  items: o.items.map((i) => ({ name: i.name, size: i.size, temperature: i.temperature, qty: i.qty })),
  delivery,
});

/**
 * 調理ボードか配車ボードに出ている注文から探す（注文 1 件だけを返す API が無いため）。
 * どちらにも無い（終わった注文）・読めないときは null。連絡は、注文の要点が無くても出す
 */
export async function loadOrderBrief(token: string, publicId: string, api: StaffApi = apiRequest): Promise<StaffOrderBrief | null> {
  const board = await loadOrders(token, { storeId: null }, api);
  const cooking = board.state === 'ok' ? board.data.find((o) => o.public_id === publicId) : undefined;
  if (cooking) return brief(cooking, deliveryOf(cooking));
  const dispatch = await loadDispatchBoard(token, { storeId: null }, api);
  const moving = dispatch.state === 'ok' ? dispatch.data.orders.find((o) => o.public_id === publicId) : undefined;
  return moving ? brief(moving, moving.delivery) : null;
}
