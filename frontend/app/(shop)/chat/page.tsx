import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { ChatRoom } from '../../../src/chat/ChatRoom';
import { ChatStart } from '../../../src/chat/ChatStart';
import { isThreadId } from '../../../src/chat/relay';
import { LoadError } from '../../../src/components/shop/LoadError';
import { CHAT_THREAD_COOKIE } from '../../../src/lib/shop/constants';
import { SHOP_TIME_ZONE } from '../../../src/lib/shop/format';
import { getChatThread, getStores } from '../../../src/lib/shop/queries';
import { getShopCtx } from '../../../src/lib/shop/session';
import { newChatAction, startChatAction } from '../../shop-actions/chat';
import { placeOrderAction } from '../../shop-actions/orders';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '相談' };

// 相談（チャット）: 会話があれば続きを、無ければ店を選ぶ画面を出す
export default async function ChatPage() {
  return (
    <>
      <h1>相談</h1>
      <ChatBody />
    </>
  );
}

async function ChatBody() {
  const ctx = await getShopCtx();
  const threadId = (await cookies()).get(CHAT_THREAD_COOKIE)?.value;
  if (isThreadId(threadId)) {
    const thread = await getChatThread(ctx, threadId);
    if (thread.ok) return <ChatRoom key={thread.data.id} thread={thread.data} confirmAction={placeOrderAction} newChatAction={newChatAction} timeZone={SHOP_TIME_ZONE} />;
    // 404 は、期限切れか、ほかの利用者の会話。店を選ぶ画面から始めなおす
    if (thread.status !== 404) return <LoadError error={thread.error} status={thread.status} />;
  }
  const stores = await getStores(ctx);
  return stores.ok ? <ChatStart stores={stores.data} startAction={startChatAction} /> : <LoadError error={stores.error} status={stores.status} />;
}
