// スタッフのアカウントの区分（画面の出し分け。権限の本体は API が毎回確かめる）。店長の画面からも使う。
import type { Staff } from '../contract';

/** 全店の店長（店に属さない manager）。店を選べる。顧客の分析を見られる */
export const isAllStoreManager = (staff: Pick<Staff, 'role' | 'store_id'>): boolean => staff.role === 'manager' && staff.store_id === null;
