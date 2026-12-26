-- アプリ内のお知らせ（docs/order-flow.md「通知」）。新しい表・索引・権限だけ。既存の表への ALTER・書き込みは無い。
-- ロック: 参照先の users・stores・staff_accounts・orders・order_events・order_messages に、外部キーの作成の間だけ SHARE ROW EXCLUSIVE
--         （書き込みを待たせ、読み取りは通す）がかかる。一瞬で終わる。
-- 個人情報: 文は持たない（種類だけ。画面が文にする）。住所・品名・連絡の本文は入れない。30 日で worker が消す。

-- 宛先は、顧客・店・配達員のちょうど 1 つ。店の未読は、店で 1 つ（だれかが読めば既読）。
-- もとになった出来事は、注文の履歴（event_id）か連絡（message_id）の、ちょうど 1 つ。
CREATE TABLE notifications (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id  integer REFERENCES users(id) ON DELETE RESTRICT,
  store_id     integer REFERENCES stores(id) ON DELETE RESTRICT,
  courier_id   integer REFERENCES staff_accounts(id) ON DELETE RESTRICT,
  order_id     bigint  NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  kind         text    NOT NULL,
  event_id     bigint  REFERENCES order_events(id) ON DELETE RESTRICT,
  message_id   bigint  REFERENCES order_messages(id) ON DELETE RESTRICT,
  created_at   timestamptz NOT NULL,
  read_at      timestamptz,
  CHECK (num_nonnulls(customer_id, store_id, courier_id) = 1),
  CHECK (num_nonnulls(event_id, message_id) = 1),
  CHECK (starts_with(kind, 'message_') = (message_id IS NOT NULL)),
  CHECK (CASE
    WHEN customer_id IS NOT NULL THEN kind IN ('accepted', 'preparing', 'ready', 'picked_up', 'delivering', 'delivered', 'completed', 'cancelled',
                                               'delivery_absent', 'delivery_failed', 'redelivery', 'message_store', 'message_courier')
    WHEN store_id IS NOT NULL THEN kind IN ('cancelled', 'picked_up', 'delivering', 'delivered', 'delivery_absent', 'delivery_failed', 'message_customer', 'message_courier')
    ELSE kind IN ('assigned', 'cancelled', 'message_customer', 'message_store') END)
);
-- 同じ出来事で、同じ相手に 2 件できない（宛先の列は、使わない 2 つが NULL なので、NULL どうしも同じとみなす）
CREATE UNIQUE INDEX notifications_event_once ON notifications (event_id, customer_id, store_id, courier_id) NULLS NOT DISTINCT WHERE event_id IS NOT NULL;
CREATE UNIQUE INDEX notifications_message_once ON notifications (message_id, customer_id, store_id, courier_id) NULLS NOT DISTINCT WHERE message_id IS NOT NULL;
-- 一覧（新しい順）
CREATE INDEX notifications_customer ON notifications (customer_id, id) WHERE customer_id IS NOT NULL;
CREATE INDEX notifications_store ON notifications (store_id, id) WHERE store_id IS NOT NULL;
CREATE INDEX notifications_courier ON notifications (courier_id, id) WHERE courier_id IS NOT NULL;
-- 未読を数える
CREATE INDEX notifications_customer_unread ON notifications (customer_id) WHERE customer_id IS NOT NULL AND read_at IS NULL;
CREATE INDEX notifications_store_unread ON notifications (store_id) WHERE store_id IS NOT NULL AND read_at IS NULL;
CREATE INDEX notifications_courier_unread ON notifications (courier_id) WHERE courier_id IS NOT NULL AND read_at IS NULL;
-- 古いお知らせの掃除（backend/sweep.go）
CREATE INDEX notifications_created ON notifications (created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON notifications TO shop_order_app;
