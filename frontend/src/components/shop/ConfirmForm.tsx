'use client';

import { useState, type ReactNode } from 'react';
import type { FormAction } from '../../lib/shop/types';
import { ActionForm } from './ActionForm';
import { SubmitButton, type ButtonKind } from './SubmitButton';

type Props = {
  action: FormAction;
  /** フォームで送る項目 */
  field: string;
  value: string | number;
  /** 1 回目のボタン */
  openLabel: string;
  openKind: ButtonKind;
  openAriaLabel?: string;
  /** 2 回目（送る）のボタン */
  confirmLabel: string;
  confirmAriaLabel?: string;
  pendingLabel: string;
  /** 確認の文 */
  children: ReactNode;
};

/** 押し間違いを防ぐ 2 段階のボタン。1 回目は確認に変わり、2 回目で送る（取消し・削除で共通） */
export function ConfirmForm({ action, field, value, openLabel, openKind, openAriaLabel, confirmLabel, confirmAriaLabel, pendingLabel, children }: Props) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" className={`shop-btn shop-btn-${openKind}`} aria-label={openAriaLabel} onClick={() => setConfirming(true)}>
        {openLabel}
      </button>
    );
  }
  return (
    <ActionForm action={action} className="shop-cancel-form">
      <input type="hidden" name={field} value={value} />
      <p role="alert">{children}</p>
      <div className="shop-actions">
        <SubmitButton kind="danger" pendingLabel={pendingLabel} ariaLabel={confirmAriaLabel}>
          {confirmLabel}
        </SubmitButton>
        <button type="button" className="shop-btn shop-btn-secondary" onClick={() => setConfirming(false)}>
          やめる
        </button>
      </div>
    </ActionForm>
  );
}
