import type { FormAction } from '../../lib/shop/types';
import { ActionForm } from './ActionForm';
import { SubmitButton } from './SubmitButton';

type Props = {
  /** 選択肢の名前（「〜は選べません」の読み上げ） */
  name: string;
  selected: boolean;
  selectable: boolean;
  /** 選べない理由を出している要素の id */
  reasonId: string;
  action: FormAction;
  /** フォームで送る項目 */
  field: string;
  value: string | number;
  buttonLabel: string;
  buttonAriaLabel: string;
  pendingLabel?: string;
  formClassName?: string;
};

/** 選択肢 1 つの操作: 選択中の印・選ぶボタン・「選べません」のどれか（店・住所・受け取り方法で共通） */
export function ChoiceControl({ name, selected, selectable, reasonId, action, field, value, buttonLabel, buttonAriaLabel, pendingLabel, formClassName = 'shop-choice-form' }: Props) {
  if (selected) return <span className="shop-tag-ok">選択中</span>;
  if (!selectable) {
    return (
      <button type="button" className="shop-btn shop-btn-secondary" disabled aria-label={`${name}は選べません`} aria-describedby={reasonId}>
        選べません
      </button>
    );
  }
  return (
    <ActionForm action={action} className={formClassName}>
      <input type="hidden" name={field} value={value} />
      <SubmitButton kind="secondary" ariaLabel={buttonAriaLabel} pendingLabel={pendingLabel}>
        {buttonLabel}
      </SubmitButton>
    </ActionForm>
  );
}
