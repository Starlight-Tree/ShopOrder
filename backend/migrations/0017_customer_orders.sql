-- 個別の顧客の画面（全店の店長だけ。docs/analytics.md）。analytics に仮名 ID ごとの注文の表を、public に操作履歴の表を足す。
-- 新しい表・索引・トリガー・権限だけ。既存の表への ALTER・書き込みは無い。
-- ロック: 参照先の staff_accounts に、外部キーの作成の間だけ SHARE ROW EXCLUSIVE（書き込みを待たせ、読み取りは通す）がかかる。小さい表で、一瞬で終わる。
-- 個人情報: customer_orders は仮名 ID だけ。注文番号・時刻・users.id・氏名・メール・住所は入れない（元の注文と突き合わせて、だれか分かるため）。

-- 仮名 ID × 日付 × その日の何件目か。RFM（customer_rfm）と同じ 90 日の、completed の注文。作るのは api analytics-build、読むのは API。
-- 元の表への外部キーは持たない（作り直せる派生データ。0006 と同じ）。店の名前と品目は、作成時の写し。
CREATE TABLE analytics.customer_orders (
  pseudonym_id   text     NOT NULL,
  business_date  date     NOT NULL,
  seq            smallint NOT NULL CHECK (seq > 0),
  store_id       integer  NOT NULL,
  store_name     text     NOT NULL,
  fulfillment    text     NOT NULL CHECK (fulfillment IN ('pickup', 'delivery')),
  total_lumi     integer  NOT NULL CHECK (total_lumi >= 0),
  items          jsonb    NOT NULL,                              -- [{"name", "size", "temperature", "qty"}]
  built_at       timestamptz NOT NULL,
  PRIMARY KEY (pseudonym_id, business_date, seq)
);
GRANT SELECT ON analytics.customer_orders TO shop_order_app;

-- 操作履歴（追記のみ）。だれが・いつ・どの区分の一覧（list）・どの仮名 ID（customer）を・どの理由で見たか。
-- view_id は、理由を選んで開いた 1 回の閲覧。list の行がその始まりで、期限（60 分）と「自分が開いたものか」も、この行で決める。
CREATE TABLE customer_view_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  view_id       uuid    NOT NULL,
  staff_id      integer NOT NULL REFERENCES staff_accounts(id) ON DELETE RESTRICT,
  kind          text    NOT NULL CHECK (kind IN ('list', 'customer')),
  segment       text    NOT NULL CHECK (segment IN ('loyal', 'regular', 'light', 'at_risk', 'dormant')),
  pseudonym_id  text    CHECK (pseudonym_id ~ '^[0-9a-f]{32}$'),
  reason        text    NOT NULL CHECK (reason IN ('inquiry', 'suggestion', 'improvement')),
  at            timestamptz NOT NULL,
  CHECK ((kind = 'customer') = (pseudonym_id IS NOT NULL))
);
CREATE UNIQUE INDEX customer_view_log_list ON customer_view_log (view_id) WHERE kind = 'list';
CREATE INDEX customer_view_log_customer ON customer_view_log (pseudonym_id, id) WHERE kind = 'customer';

CREATE TRIGGER customer_view_log_append_only
  BEFORE UPDATE OR DELETE ON customer_view_log
  FOR EACH ROW EXECUTE FUNCTION shop_order_forbid_ledger_change();

GRANT SELECT, INSERT ON customer_view_log TO shop_order_app;
