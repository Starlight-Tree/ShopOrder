/** 環境変数 LOCAL_UTC_OFFSET_HOURS（API・worker と同じ名前）の値 → 整数の時差（-12〜14。先頭の + も可）。読めない・範囲外は null */
export function parseUtcOffset(raw: string | null | undefined): number | null {
  const text = raw?.trim();
  if (!text || !/^[+-]?\d{1,2}$/.test(text)) return null;
  const hours = Number(text);
  return hours >= -12 && hours <= 14 ? hours : null;
}
