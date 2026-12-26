-- 注文ごとの連絡（お客さま・店・担当の配達員。docs/api.md）。新しい表・索引・権限だけ。既存の表への ALTER・書き込みは無い。
-- ロック: 参照先の orders・staff_accounts に、外部キーの作成の間だけ SHARE ROW EXCLUSIVE（書き込みを待たせ、読み取りは通す）がかかる。一瞬で終わる。
-- 個人情報: body は連絡の本文（🔒）。ログ・エラー・分析に出さない。保存期間（設定値 CONTACT_RETENTION_DAYS）を過ぎたら、worker が行ごと消す。

-- sender_type は、だれとして書いたか。sender_staff_id は、店・配達員のだれが書いたか（顧客のときだけ NULL。店の分は、API に出さない）。
-- client_id は、画面が 1 通ごとに作る ID。同じ送信のやり直しで 2 件にしない。
CREATE TABLE order_messages (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id         bigint  NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  sender_type      text    NOT NULL CHECK (sender_type IN ('customer', 'store', 'courier')),
  sender_staff_id  integer REFERENCES staff_accounts(id) ON DELETE RESTRICT,
  body             text    NOT NULL CHECK (char_length(body) BETWEEN 1 AND 200),
  client_id        uuid    NOT NULL,
  created_at       timestamptz NOT NULL,
  CHECK ((sender_type = 'customer') = (sender_staff_id IS NULL)),
  UNIQUE (order_id, sender_type, client_id)
);
CREATE INDEX order_messages_order ON order_messages (order_id, id);

GRANT SELECT, INSERT, UPDATE, DELETE ON order_messages TO shop_order_app;
