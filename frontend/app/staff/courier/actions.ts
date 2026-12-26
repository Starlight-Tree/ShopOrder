'use server';
// 配達員の操作の Server Action。ブラウザーから呼ばれるので、毎回 Cookie のトークンを読み、API が権限（配達員か・自分の担当か）を確かめる。
// 認証切れ（401）のときは、Cookie を消してログインへ。暗証コードは、ここでも、ログや戻り値に出さない。
import { refresh, revalidatePath } from 'next/cache';
import { performRead, performSend } from '../../../src/contact/api';
import type { ReadInput, SendInput, SendResult } from '../../../src/contact/types';
import { runWithStaffToken } from '../../../src/lib/staff/action-session';
import { performCourierAction } from '../../../src/lib/staff/courier-commands';
import type { CourierActionInput, DeliveryOutcome } from '../../../src/lib/staff/delivery-types';
import { readStaffToken } from '../../../src/lib/staff/session';

export async function courierAction(input: CourierActionInput): Promise<DeliveryOutcome> {
  const result = await runWithStaffToken((token) => performCourierAction(token, input));
  // 成功と、状態が変わった（他の人が先に操作・暗証コードの回数が減った）ときは、一覧を最新にする
  if (result.ok || result.refresh) revalidatePath('/staff/courier');
  return result;
}

/** 配達員のお知らせを既読にする。連絡の欄が開いたときに自動でも呼ばれるので、認証切れでも、ここではログインへ移さない（次の更新で移る） */
export async function readNoticesAction(input: ReadInput): Promise<{ unread: number } | null> {
  const staffToken = await readStaffToken();
  return staffToken ? performRead({ side: 'courier', staffToken }, input) : null;
}

/** お客さま・店へ連絡を送る。本文は、ログや戻り値に出さない */
export async function sendMessageAction(input: SendInput): Promise<SendResult> {
  const result = await runWithStaffToken((staffToken) => performSend({ side: 'courier', staffToken }, input));
  if (result.ok) refresh();
  return result;
}
