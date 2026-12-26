'use server';
// 個別の顧客の Server Action。ブラウザーから呼ばれるので、毎回 Cookie のトークンを読み、API が権限（全店の店長か）を確かめる。
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { clearedManagerCookieOptions, MANAGER_COOKIE } from '../../../../src/lib/manager/cookie';
import { performOpenSegment, type OpenSegmentInput, type OpenSegmentResult } from '../../../../src/lib/manager/customer-view-api';
import { readManagerToken } from '../../../../src/lib/manager/session';

/** 理由を選んで、区分の一覧を開く。操作履歴に 1 行残る */
export async function openSegmentAction(input: OpenSegmentInput): Promise<OpenSegmentResult> {
  const token = await readManagerToken();
  if (!token) redirect('/manager/login');
  const result = await performOpenSegment(token, input);
  if (!result.ok && result.kind === 'unauthorized') {
    (await cookies()).set(MANAGER_COOKIE, '', clearedManagerCookieOptions(process.env.NODE_ENV));
    redirect('/manager/login');
  }
  return result;
}
