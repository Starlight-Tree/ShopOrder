-- スタッフのログインの制限を、email ごとに加えて、接続元（IP）ごと・全体でも数えられるようにする（docs/api.md「認証」）。
-- ip_hash は、IP（IPv6 は /64 まで）の SHA-256。NULL は、この列を足す前の試行（IP の制限では数えない。全体の制限では数える）。
-- 個人情報: IP そのものは入れない。ただし IPv4 は総当たりでハッシュから戻せるので、匿名ではない。行は worker が 1 日で消す（backend/sweep.go）。ログに出さない。
-- ロック: staff_login_attempts に、列を足す一瞬だけ ACCESS EXCLUSIVE、索引を作る間だけ SHARE（書き込みを待たせる）。1 日分の試行だけの小さい表で、一瞬で終わる。
-- 索引は時刻だけ: 数えるのは 15 分の窓の行で、全体の上限（backend/limits.go）より増えない。
ALTER TABLE staff_login_attempts ADD COLUMN ip_hash text;
CREATE INDEX staff_login_attempts_at ON staff_login_attempts (at);
