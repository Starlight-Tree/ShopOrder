/** 注文の公開 ID（例: K7M2Q9XD）。URL のパスへ入れるので、記号を許さない */
export function isValidPublicId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[A-Za-z0-9]{4,32}$/.test(raw);
}
