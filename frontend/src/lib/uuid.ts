const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** UUID の形か。URL のパスや本文へ入れる前に確かめる */
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
