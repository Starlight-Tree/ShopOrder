-- 宅配の分析（docs/metrics.md「宅配」）。analytics に、日次集計の表を 2 つ足す。新しい表・索引・権限だけ。既存の表への ALTER・書き込みは無い。
-- 作るのは api analytics-build、読むのは GET /api/analytics/delivery。元の表への外部キーは持たない（作り直せる派生データ。0006 と同じ）。
-- 個人情報: 無い。住所・顧客・配達員は入れない（区画と、件数・金額・秒数だけ）。

-- 店 × 営業日（注文を受けた日）× 区画。宅配の注文が終わった（届いた・渡せなかった）ものだけ。行が無い日は、宅配が 0 件（営業日かどうかは daily_store_summary で見る）。
-- p50・p90 は、日ごとの値を足しても期間の値にならないので、1 件ごとの秒数を配列で持つ（小さい順）。
CREATE TABLE analytics.daily_delivery_stats (
  store_id       integer   NOT NULL,
  business_date  date      NOT NULL,
  zone_id        integer   NOT NULL,
  zone_name      text      NOT NULL,                              -- 作成時の写し
  orders         integer   NOT NULL CHECK (orders >= 0),          -- completed の件数
  sales_lumi     integer   NOT NULL CHECK (sales_lumi >= 0),      -- completed の total_lumi の合計（送料込み）
  fee_lumi       integer   NOT NULL CHECK (fee_lumi >= 0),        -- そのうちの送料
  attempts       integer   NOT NULL CHECK (attempts >= 0),        -- 届けに行って結果が出た回数（再配達を含む）
  absent         integer   NOT NULL CHECK (absent >= 0),          -- そのうち、不在だった回数
  failed_other   integer   NOT NULL CHECK (failed_other >= 0),    -- そのうち、不在のほかの理由で渡せなかった回数
  door_seconds   integer[] NOT NULL,                              -- 受付から到着まで（当日の枠で届いた注文だけ）
  ride_seconds   integer[] NOT NULL,                              -- 出発から到着まで（届いた注文）
  built_at       timestamptz NOT NULL,
  CHECK (absent + failed_other <= attempts),
  PRIMARY KEY (store_id, business_date, zone_id)
);
CREATE INDEX daily_delivery_stats_date ON analytics.daily_delivery_stats (business_date, store_id);

-- 店 × 日付（枠の日）× 時（枠の開始の、店のローカル時刻の時）。時間枠の上限と予約の合計。営業日だけ。
CREATE TABLE analytics.daily_delivery_slots (
  store_id       integer  NOT NULL,
  business_date  date     NOT NULL,
  hour           smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),
  capacity       integer  NOT NULL CHECK (capacity > 0),
  booked         integer  NOT NULL CHECK (booked BETWEEN 0 AND capacity),
  built_at       timestamptz NOT NULL,
  PRIMARY KEY (store_id, business_date, hour)
);
CREATE INDEX daily_delivery_slots_date ON analytics.daily_delivery_slots (business_date, store_id);

GRANT SELECT ON analytics.daily_delivery_stats, analytics.daily_delivery_slots TO shop_order_app;
