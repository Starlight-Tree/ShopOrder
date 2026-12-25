// スタッフの Server Action の共通: Cookie のトークンで操作を流し、認証切れ（401）なら Cookie を消してログインへ。
// 'use server' を付けない（付けると、ここの関数がブラウザーから呼べる入口になる）。
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { clearedCookieOptions, STAFF_COOKIE } from './cookie';
import { readStaffToken } from './session';
import type { FailureKind } from './types';

type Outcome = { ok: true } | { ok: false; kind: FailureKind };

/** Cookie を消して、ログインへ */
export async function clearCookieAndLogin(): Promise<never> {
  (await cookies()).set(STAFF_COOKIE, '', clearedCookieOptions(process.env.NODE_ENV));
  return redirect('/staff/login');
}

/** Cookie のトークンで op を流す。Cookie が無ければ、op を呼ばずにログインへ。op の結果が認証切れなら、Cookie を消してログインへ */
export async function runWithStaffToken<T extends Outcome>(op: (token: string) => Promise<T>): Promise<T> {
  const token = await readStaffToken();
  if (!token) return redirect('/staff/login');
  const result = await op(token);
  if (!result.ok && result.kind === 'unauthorized') return clearCookieAndLogin();
  return result;
}
