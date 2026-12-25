'use client';
// 調理ボードと配車ボードで同じ表示の部品（上の欄・結果の文・品の一覧）。操作の実行は、それぞれのボードが持つ。
import type { OrderItem } from '../../lib/contract';
import { itemSpec } from '../../lib/staff/orders';
import type { Store } from '../../lib/types';
import { StoreSelect } from './StoreSelect';
import { REFRESH_INTERVAL_MS } from './useAutoRefresh';

export type BoardMessage = { kind: 'ok' | 'error'; text: string };

type ToolbarProps = {
  /** 店の選択を出す（全店の店長だけ） */
  stores: readonly Pick<Store, 'id' | 'name'>[] | null;
  showStoreSelect: boolean;
  selectedStoreId: number | null;
  onRefresh: () => void;
};

/** 店の選択と「今すぐ更新」 */
export function BoardToolbar({ stores, showStoreSelect, selectedStoreId, onRefresh }: ToolbarProps) {
  return (
    <div className="st-toolbar">
      {showStoreSelect && stores ? <StoreSelect stores={stores} selectedId={selectedStoreId} allowAll /> : null}
      <div className="st-toolbar-refresh">
        <p className="muted">{REFRESH_INTERVAL_MS / 1000} 秒ごとに自動で更新します（この画面を開いている間）</p>
        <button type="button" className="st-btn st-btn-secondary" onClick={onRefresh}>
          今すぐ更新
        </button>
      </div>
    </div>
  );
}

/** 操作の結果の文。常に存在する領域の中身を差し替える（領域ごと出すと、読み上げられないことがある） */
export function BoardResult({ message }: { message: BoardMessage | null }) {
  return (
    <div className="st-live" role="status" aria-live="polite" aria-atomic="true">
      {message ? (
        <p className={message.kind === 'error' ? 'st-message st-message-error' : 'st-message st-message-ok'}>
          <span className="st-message-label">{message.kind === 'error' ? '操作できませんでした' : '完了'}</span>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}

/** 注文の品の一覧（品名・サイズと温度・数量） */
export function OrderItems({ items }: { items: readonly Pick<OrderItem, 'name' | 'size' | 'temperature' | 'qty'>[] }) {
  return (
    <ul className="st-items">
      {items.map((item, i) => {
        const spec = itemSpec(item);
        return (
          <li key={`${item.name}-${item.size}-${item.temperature}-${i}`}>
            <span className="st-item-name">{item.name}</span>
            {spec ? <span className="st-item-spec">{spec}</span> : null}
            <span className="st-item-qty">
              <span aria-hidden="true">× </span>
              <span className="sr-only">数量 </span>
              {item.qty}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
