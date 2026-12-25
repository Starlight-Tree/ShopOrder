import { ActionForm } from '../components/shop/ActionForm';
import { SubmitButton } from '../components/shop/SubmitButton';
import { closedLabel } from '../lib/format';
import type { FormAction } from '../lib/shop/types';
import { groupStoresByArea, storeStatus } from '../lib/shop/view';
import type { Store } from '../lib/types';

/** 相談を始める画面。店を選ぶと会話が始まる（会話の途中で、店は変えられない） */
export function ChatStart({ stores, startAction }: { stores: Store[]; startAction: FormAction }) {
  return (
    <>
      <p className="lead">AI 店員と話しながら、品を選んでカートに入れられます。注文の確定は、確認カードのボタンで行います。</p>
      <section className="shop-panel" aria-labelledby="chat-stores">
        <h2 id="chat-stores">相談する店を選ぶ</h2>
        <p className="muted">受け取る店です。会話の途中では変えられません。営業中の店から選べます。</p>
        <div className="shop-chat-areas">
          {groupStoresByArea(stores).map(({ area, stores: inArea }) => (
            <div key={area} className="shop-store-area">
              <h3>{area}</h3>
              <ul className="shop-store-list">
                {inArea.map((s) => (
                  <StoreRow key={s.id} store={s} startAction={startAction} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
      <p className="muted">宅配をしている店では、宅配も相談できます。住所の登録は「お届け先」の画面で行います。別の店のカートがあるときは、選んだ店の店頭でのお渡しに変わります。</p>
      <p className="muted">会話は 30 日で見られなくなります。アレルギーのある方は、ご注文の前に、お店へご確認ください。</p>
    </>
  );
}

function StoreRow({ store, startAction }: { store: Store; startAction: FormAction }) {
  const status = storeStatus(store);
  const reasonId = `chat-store-${store.id}-reason`;
  return (
    <li className="shop-store">
      <div className="shop-store-info">
        <p className="card-title">{store.name}</p>
        <p className="muted">
          {store.open_time}〜{store.close_time}・{closedLabel(store.closed_weekday)}
        </p>
        {status.selectable ? null : (
          <p id={reasonId} className="shop-store-reason">
            {status.reason}
          </p>
        )}
      </div>
      {status.selectable ? (
        <ActionForm action={startAction} className="shop-store-form">
          <input type="hidden" name="store_id" value={store.id} />
          <SubmitButton kind="secondary" ariaLabel={`${store.name}で相談を始める`}>
            この店で始める
          </SubmitButton>
        </ActionForm>
      ) : (
        <button type="button" className="shop-btn shop-btn-secondary" disabled aria-label={`${store.name}は選べません`} aria-describedby={reasonId}>
          選べません
        </button>
      )}
    </li>
  );
}
