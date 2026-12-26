// 店長の「個別の顧客」の、画面に依らない部分: 理由と区分の文・開けるか・仮名 ID の見せ方・URL。
import type { SegmentCell, SegmentKey, ViewReason } from './types';

export const VIEW_REASONS: Record<ViewReason, string> = {
  inquiry: '注文・配達の問い合わせを確かめる',
  suggestion: '商品の提案を考える',
  improvement: '店の改善を考える',
};

/** 区分の決め方（docs/metrics.md） */
export const SEGMENT_NOTES: Record<SegmentKey, string> = {
  loyal: '直近 14 日以内に注文・30 回以上',
  regular: '直近 14 日以内に注文・10〜29 回',
  light: '直近 14 日以内に注文・9 回以下',
  at_risk: '最後の注文が 15〜30 日前',
  dormant: '最後の注文が 31 日以上前',
};

/** 区分の一覧を開けるか。人数を隠している区分と 0 人の区分は開けない（API も 409） */
export const canOpenSegment = (cell: Pick<SegmentCell, 'customers' | 'suppressed'>): boolean => !cell.suppressed && cell.customers !== null && cell.customers > 0;

/** 仮名 ID（32 桁）の見せ方。先頭の 8 桁を "7f3a-92c1" の形で */
export const shortCustomerId = (id: string): string => `${id.slice(0, 4)}-${id.slice(4, 8)}`;

export const isCustomerId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

/** ?offset=・?before= の値 → 0 以上の整数。それ以外は null */
export function parseCursor(raw: string | string[] | undefined): number | null {
  return typeof raw === 'string' && /^\d{1,15}$/.test(raw) ? Number(raw) : null;
}

export const viewHref = (viewId: string, offset = 0): string => `/manager/customers/views/${viewId}${offset > 0 ? `?offset=${offset}` : ''}`;
