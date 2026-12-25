-- 冪等キーの掃除（backend/sweep.go。保持期間を過ぎたキーを消す）が、作られた時刻で探すための索引。
-- ロック: idempotency_keys に、索引を作る間だけ SHARE（注文の確定を待たせ、読み取りは通す）。注文 1 件に 1 行の小さい表で、一瞬で終わる。個人情報: 無い。
CREATE INDEX idempotency_keys_created ON idempotency_keys (created_at);
