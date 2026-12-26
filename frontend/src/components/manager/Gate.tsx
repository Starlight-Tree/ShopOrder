import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ViewLoaded } from '../../lib/manager/customer-view-api';
import { MGMSG } from '../../lib/manager/messages';
import type { Loaded } from '../../lib/manager/loaders';
import type { ManagerContext } from '../../lib/manager/context';
import { ApiUnavailable, Notice } from './Notice';

/** 分析画面に入れないとき（API に聞けない・配達員）の表示 */
export function blockedView(ctx: Exclude<ManagerContext, { kind: 'ok' }>, href: string) {
  if (ctx.kind === 'unavailable') return <ApiUnavailable href={href} />;
  return (
    <>
      <h1>分析</h1>
      <Notice kind="info" title={MGMSG.courier} />
    </>
  );
}

/**
 * 取得に失敗したときの表示。認証切れ（401）は、Cookie を消す経路へ（redirect）。
 * 成功なら null（呼ぶ側が中身を出す）。
 */
export function failureView<T>(loaded: Loaded<T>, title: string) {
  if (loaded.state === 'ok') return null;
  if (loaded.state === 'unauthorized') return redirect('/manager/expired');
  const message = loaded.state === 'forbidden' ? MGMSG.forbidden : loaded.unreachable ? MGMSG.unreachable : MGMSG.generic;
  return (
    <Notice title={title}>
      <p>{message}</p>
    </Notice>
  );
}

/** 顧客の分析は、全店の店長だけ（店舗スタッフと、店に属する店長は不可。API も 403） */
export function CustomersForbidden() {
  return (
    <>
      <h1>顧客</h1>
      <Notice kind="info" title={MGMSG.customersOnlyManager} />
    </>
  );
}

const VIEW_CLOSED = {
  expired: '一覧を開いてから 60 分たったので、閉じました',
  hidden: MGMSG.segmentHidden,
  missing: 'この一覧、または顧客は見つかりませんでした',
} as const;

/** 個別の顧客の一覧・1 人を出せないとき。見られなくなったときは、区分へ戻って選び直す案内 */
export function viewFailure<T>(loaded: ViewLoaded<T>, title: string) {
  if (loaded.state !== 'expired' && loaded.state !== 'hidden' && loaded.state !== 'missing') return failureView(loaded, title);
  return (
    <Notice kind="info" title={VIEW_CLOSED[loaded.state]}>
      <p>区分へ戻って、もう一度選び直してください。</p>
      <p>
        <Link href="/manager/customers" className="mg-btn">
          区分へ戻る
        </Link>
      </p>
    </Notice>
  );
}
