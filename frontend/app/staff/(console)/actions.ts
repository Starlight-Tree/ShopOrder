'use server';
// 業務画面の Server Action。ブラウザーから呼ばれるので、毎回 Cookie のトークンを読み、API が権限を確かめる。
// 認証切れ（401）のときは、Cookie を消してログインへ。
import { revalidatePath } from 'next/cache';
import { performRead } from '../../../src/contact/api';
import type { ReadInput } from '../../../src/contact/types';
import { clearCookieAndLogin, runWithStaffToken } from '../../../src/lib/staff/action-session';
import { performLogout, performStockOp, performTransition } from '../../../src/lib/staff/commands';
import { readStaffToken } from '../../../src/lib/staff/session';
import type { StockFormState, StockOp, TransitionInput, TransitionResult } from '../../../src/lib/staff/types';

export async function transitionAction(input: TransitionInput): Promise<TransitionResult> {
  const result = await runWithStaffToken((token) => performTransition(token, input));
  // 成功と、他の人が先に操作した（409・404）ときは、ボードを最新にする
  if (result.ok || result.kind === 'conflict' || result.kind === 'not_found') revalidatePath('/staff');
  return result;
}

export async function logoutAction(): Promise<void> {
  const token = await readStaffToken();
  if (token) await performLogout(token);
  await clearCookieAndLogin();
}

/** 店のお知らせを既読にする。画面が開いたときに自動でも呼ばれるので、認証切れでも、ここではログインへ移さない（次の更新で移る） */
export async function readNoticesAction(input: ReadInput): Promise<{ unread: number } | null> {
  const staffToken = await readStaffToken();
  return staffToken ? performRead({ side: 'store', staffToken }, input) : null;
}

async function runStock(op: StockOp, prev: StockFormState, formData: FormData): Promise<StockFormState> {
  const result = await runWithStaffToken((token) =>
    performStockOp(token, op, {
      itemId: formData.get('item_id'),
      amount: formData.get(op === 'adjust' ? 'delta' : 'qty'),
      reason: formData.get('reason'),
    }),
  );
  if (result.ok || (!result.ok && result.kind === 'not_found')) revalidatePath('/staff/stock');
  return { status: result.ok ? 'ok' : 'error', message: result.message, seq: prev.seq + 1 };
}

export async function receiveStockAction(prev: StockFormState, formData: FormData): Promise<StockFormState> {
  return runStock('receive', prev, formData);
}
export async function wasteStockAction(prev: StockFormState, formData: FormData): Promise<StockFormState> {
  return runStock('waste', prev, formData);
}
export async function adjustStockAction(prev: StockFormState, formData: FormData): Promise<StockFormState> {
  return runStock('adjust', prev, formData);
}
