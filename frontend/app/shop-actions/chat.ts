'use server';

import { refresh } from 'next/cache';
import { cookies } from 'next/headers';
import { chatErrorText } from '../../src/chat/errors';
import { CHAT_THREAD_COOKIE } from '../../src/lib/shop/constants';
import { formString, parseId } from '../../src/lib/shop/input';
import { postChatThread } from '../../src/lib/shop/queries';
import { getShopCtx } from '../../src/lib/shop/session';
import type { ActionState } from '../../src/lib/shop/types';

/** 店を選んで、会話を始める（POST /api/chat/threads）。会話の ID は Cookie に入れ、本人のものかは API が毎回確かめる */
export async function startChatAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const storeId = parseId(formString(formData, 'store_id'));
  if (storeId === null) return { ok: false, message: chatErrorText('store_not_found') };
  const r = await postChatThread(await getShopCtx(), storeId);
  if (!r.ok) return { ok: false, message: chatErrorText(r.error.code) };
  (await cookies()).set(CHAT_THREAD_COOKIE, r.data.id, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30 });
  refresh();
  return { ok: true };
}

/** 店を選ぶ画面に戻る。前の会話は消さない（保存期間を過ぎると API が消す） */
export async function newChatAction(): Promise<ActionState> {
  (await cookies()).delete(CHAT_THREAD_COOKIE);
  refresh();
  return { ok: true };
}
