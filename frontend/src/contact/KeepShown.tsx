'use client';

import { useRef, type ReactNode } from 'react';

/**
 * 更新が失敗したら（failure があるとき）、失敗の知らせの下に、前に出せた画面を出し続ける。
 * 自動の更新が 1 回失敗しただけで画面ごと差し替わると、書きかけの連絡が消えるため。自動の更新も続くので、つながれば元に戻る
 */
export function KeepShown({ failure, children }: { failure: ReactNode; children: ReactNode }) {
  const last = useRef<ReactNode>(null);
  if (!failure) last.current = children; // 同じ値を入れ直すだけなので、描画の中で書いてよい
  return (
    <>
      {failure}
      {last.current}
    </>
  );
}
