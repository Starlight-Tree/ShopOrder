'use client';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition, type FormEvent } from 'react';
import type { OpenSegmentInput, OpenSegmentResult } from '../../lib/manager/customer-view-api';
import { canOpenSegment, SEGMENT_NOTES, VIEW_REASONS, viewHref } from '../../lib/manager/customer-views';
import { MGMSG } from '../../lib/manager/messages';
import { peopleText } from '../../lib/manager/series';
import type { SegmentCell, ViewReason } from '../../lib/manager/types';

export type OpenSegmentAction = (input: OpenSegmentInput) => Promise<OpenSegmentResult>;

/** 区分から顧客を見る: 区分を選ぶ → 理由を選ぶ → 一覧。人数を隠している区分は開けない */
export function SegmentPicker({ segments, action }: { segments: readonly SegmentCell[]; action: OpenSegmentAction }) {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <section className="mg-card" aria-labelledby="mg-segments">
      <div className="mg-card-head">
        <h2 id="mg-segments">区分から顧客を見る</h2>
      </div>
      <p className="mg-summary">名前・住所・電話は出ません。「5 人未満」と出ている区分は、だれか分かってしまうおそれがあるので開けません。</p>
      <ul className="mg-seglist">
        {segments.map((cell) => {
          const open = canOpenSegment(cell);
          const expanded = open && selected === cell.segment;
          return (
            <li key={cell.segment}>
              <div className="mg-seg-info">
                <p className="mg-seg-name">{cell.label}</p>
                <p className="mg-muted">{SEGMENT_NOTES[cell.segment]}</p>
              </div>
              <p className="mg-seg-count">{peopleText(cell)}</p>
              {open ? (
                <button type="button" className="mg-btn" aria-label={`${cell.label}の一覧を見る`} aria-expanded={expanded} onClick={() => setSelected(cell.segment)}>
                  一覧を見る
                </button>
              ) : (
                <button type="button" className="mg-btn" disabled aria-label={`${cell.label}は開けません`}>
                  開けません
                </button>
              )}
              {expanded ? <ReasonForm cell={cell} action={action} onClose={() => setSelected(null)} /> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ReasonForm({ cell, action, onClose }: { cell: SegmentCell; action: OpenSegmentAction; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [reason, setReason] = useState<ViewReason | null>(null);
  const [error, setError] = useState<string | null>(null);
  const group = useId();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (reason === null) return;
    setError(null);
    startTransition(async () => {
      const result = await action({ segment: cell.segment, reason }).catch(() => null);
      // 画面が移り終わるまで、もう一度押せないようにする（押すたびに操作履歴が増えるため）
      if (result?.ok) startTransition(() => router.push(viewHref(result.viewId)));
      else setError(result?.message ?? MGMSG.generic);
    });
  }

  return (
    <form className="mg-reason" onSubmit={submit}>
      <fieldset>
        <legend>
          「{cell.label}」の {peopleText(cell)}を見る理由を選んでください
        </legend>
        {(Object.entries(VIEW_REASONS) as [ViewReason, string][]).map(([value, label]) => (
          <label key={value} className="mg-radio">
            <input type="radio" name={group} value={value} checked={reason === value} onChange={() => setReason(value)} />
            {label}
          </label>
        ))}
      </fieldset>
      <p>だれが・いつ・どの顧客を・どの理由で見たかが、操作履歴に残ります。</p>
      {error ? (
        <p className="mg-form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mg-actions">
        <button type="submit" className="mg-btn mg-btn-primary" disabled={reason === null || pending} aria-busy={pending || undefined}>
          履歴に残して一覧を開く
        </button>
        <button type="button" className="mg-btn" onClick={onClose}>
          やめる
        </button>
      </div>
    </form>
  );
}
