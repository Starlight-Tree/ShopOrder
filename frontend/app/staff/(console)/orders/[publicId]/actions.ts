'use server';
// 店の連絡の画面の Server Action。毎回 Cookie のトークンを読み、API が権限（その店の注文か）を確かめる。
// 入力の検査と API の呼び出しは src/contact/api.ts。連絡の本文は、ログや戻り値に出さない。
import { refresh } from 'next/cache';
import { performAssist, performSend } from '../../../../../src/contact/api';
import type { AssistResult, SendInput, SendResult } from '../../../../../src/contact/types';
import { runWithStaffToken } from '../../../../../src/lib/staff/action-session';

export async function sendMessageAction(input: SendInput): Promise<SendResult> {
  const result = await runWithStaffToken((staffToken) => performSend({ side: 'store', staffToken }, input));
  if (result.ok) refresh();
  return result;
}

/** AI の要約と返信案を作る（保存も送信もしない） */
export async function assistAction(publicId: string): Promise<AssistResult> {
  return runWithStaffToken((token) => performAssist(token, publicId));
}
