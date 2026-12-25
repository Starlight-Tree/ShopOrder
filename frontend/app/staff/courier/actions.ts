'use server';
// 配達員の操作の Server Action。ブラウザーから呼ばれるので、毎回 Cookie のトークンを読み、API が権限（配達員か・自分の担当か）を確かめる。
// 認証切れ（401）のときは、Cookie を消してログインへ。暗証コードは、ここでも、ログや戻り値に出さない。
import { revalidatePath } from 'next/cache';
import { runWithStaffToken } from '../../../src/lib/staff/action-session';
import { performCourierAction } from '../../../src/lib/staff/courier-commands';
import type { CourierActionInput, DeliveryOutcome } from '../../../src/lib/staff/delivery-types';

export async function courierAction(input: CourierActionInput): Promise<DeliveryOutcome> {
  const result = await runWithStaffToken((token) => performCourierAction(token, input));
  // 成功と、状態が変わった（他の人が先に操作・暗証コードの回数が減った）ときは、一覧を最新にする
  if (result.ok || result.refresh) revalidatePath('/staff/courier');
  return result;
}
