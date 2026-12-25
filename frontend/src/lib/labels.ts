// 顧客・スタッフ・店長の画面で共通の表示名。
import type { MenuItem } from './types';

export const CATEGORY_LABELS: Record<MenuItem['category'], string> = { drink: 'ドリンク', food: 'フード', beans: '豆' };

export const TEMPERATURE_LABELS: Record<string, string> = { hot: 'ホット', ice: 'アイス' };

/** 曜日。先頭が月（API の closed_weekday は 1 = 月 … 7 = 日） */
export const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'] as const;
