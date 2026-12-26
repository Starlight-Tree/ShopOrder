import { loadNotices } from '../../../src/contact/api';
import { getShopCtx } from '../../../src/lib/shop/session';

export const dynamic = 'force-dynamic';

const headers = { 'cache-control': 'no-store' };

/** 顧客のお知らせだけを取り直す（画面全体は描き直さない）。読めなければ 502（画面は、前に読めた分を出し続ける） */
export async function GET(): Promise<Response> {
  const feed = await loadNotices({ side: 'customer', ...(await getShopCtx()) });
  return feed ? Response.json(feed, { headers }) : Response.json({ code: 'unavailable' }, { status: 502, headers });
}
