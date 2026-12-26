'use server';

import { refresh } from 'next/cache';
import { performRead, performSend } from '../../src/contact/api';
import type { ReadInput, SendInput, SendResult } from '../../src/contact/types';
import { getShopCtx } from '../../src/lib/shop/session';

// 連絡の本文は個人情報。ログ・エラー文・戻り値に入れない（戻り値は固定の文だけ）。

/** お知らせを既読にする（POST /api/notifications/read）。注文の画面が開いたときにも、画面から呼ばれる */
export async function readNoticesAction(input: ReadInput): Promise<{ unread: number } | null> {
  return performRead({ side: 'customer', ...(await getShopCtx()) }, input);
}

/** お店・配達員へ連絡を送る（POST /api/orders/{id}/messages） */
export async function sendMessageAction(input: SendInput): Promise<SendResult> {
  const result = await performSend({ side: 'customer', ...(await getShopCtx()) }, input);
  if (result.ok) refresh();
  return result;
}
