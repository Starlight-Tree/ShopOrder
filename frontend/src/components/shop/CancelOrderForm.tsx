import type { FormAction } from '../../lib/shop/types';
import { ConfirmForm } from './ConfirmForm';

/** 「取消す」。押し間違いを防ぐため、1 回目は確認に変わる（2 回目で送る） */
export function CancelOrderForm({ publicId, action }: { publicId: string; action: FormAction }) {
  return (
    <ConfirmForm action={action} field="public_id" value={publicId} openLabel="取消す" openKind="danger" confirmLabel="取消しを確定する" pendingLabel="取消しています…">
      この注文を取消します。よろしいですか？（支払い済みの場合は、返金されます）
    </ConfirmForm>
  );
}
