import type { FormAction } from '../../lib/shop/types';
import { ConfirmForm } from './ConfirmForm';

/** 「削除する」。押し間違いを防ぐため、1 回目は確認に変わる（2 回目で送る） */
export function DeleteAddressForm({ addressId, label, action }: { addressId: number; label: string; action: FormAction }) {
  return (
    <ConfirmForm
      action={action}
      field="address_id"
      value={addressId}
      openLabel="削除する"
      openKind="secondary"
      openAriaLabel={`${label}を削除する`}
      confirmLabel="削除を確定する"
      confirmAriaLabel={`${label}の削除を確定する`}
      pendingLabel="削除しています…"
    >
      「{label}」を削除します。よろしいですか？（カートで選んでいた場合は、外れます。これまでの注文は変わりません）
    </ConfirmForm>
  );
}
