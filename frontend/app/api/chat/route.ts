import { relayChat } from '../../../src/chat/relay';
import { getShopCtx } from '../../../src/lib/shop/session';

export const dynamic = 'force-dynamic';

/** チャットの発言を API へ中継し、応答（SSE）をそのまま返す */
export async function POST(req: Request): Promise<Response> {
  return relayChat(req, await getShopCtx());
}
