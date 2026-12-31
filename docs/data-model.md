# データモデル（設計。実装は番号付き SQL で足す）

流儀は JobNavi と同じ: snake_case、日時は `timestamptz`、真偽は `boolean`、PK は `GENERATED ALWAYS AS IDENTITY`（外へ見せる注文などは `public_id`）、状態は `text` + `CHECK`、不変条件は部分 UNIQUE・トリガー・`CHECK` でも守る、参照される行は `ON DELETE RESTRICT`。金額・数量はすべて整数（ルミ・個）。SQL の値は常にパラメーターで渡す。

「🔒」は個人情報（ログに出さない・分析に渡さない・退会で空にする）。世界観の値（店・メニュー・価格）は [world.md](world.md) が正本で、seed が入れる。

## 店と営業

| 表 | 主な列 | 備考 |
|---|---|---|
| `areas` | code, name | 居住区・発着場・岩山・遺跡（マスタ） |
| `stores` | id, name, area_code, address, open_time, close_time, closed_weekday null, last_order_minutes（30 / 15）, mobile_order boolean, seats | 12 店。world.md の表 |
| `store_closures` | store_id, date, reason | 臨時休業・嵐の警報。分析で「休業」と「売上 0」を区別する |

## メニュー

| 表 | 主な列 | 備考 |
|---|---|---|
| `menu_items` | id, code, name, category（drink / food / beans）, description, is_seasonal, available_from / until null, is_active | 看板（OB）・季節のブレンド・帰還祭の限定（12/1〜12/25）は期間で出す |
| `menu_variants` | item_id, size（S/M/L/なし）, temperature（hot/ice/なし）, price_lumi | **価格は変種ごと**。税込の整数 |
| `option_groups` / `options` | group: item_id, name, required, max_select。option: name, price_delta_lumi, allergen_codes[] | ミルクの種類・シロップ・挽き方。アレルゲンが変わる選択肢は、ここで持つ |
| `allergens` | code, name | 食品表示の 28 品目に合わせる（実店舗化のとき再確認） |
| `store_menu` | store_id, item_id, is_available | 店ごとの品揃い。なければ全店共通 |

## 在庫（台帳 + 残高）

| 表 | 主な列 | 備考 |
|---|---|---|
| `stock_items` | id, code, name, kind（material / sellable）, unit, reorder_point, safety_stock, shelf_life_days null | 原材料（生豆・牛乳・シロップ・カップ）と販売品目（豆の袋・菓子） |
| `stock_lots` | id, store_id, item_id, received_on, roasted_on null, best_before null, unit_cost_lumi null, status | 賞味期限のあるものだけ（豆・菓子・牛乳）。引当ては FEFO |
| `stock_balances` | store_id, item_id, lot_id null, on_hand, reserved | `CHECK (on_hand >= 0 AND reserved >= 0 AND reserved <= on_hand)`。available = on_hand − reserved − safety_stock（導出） |
| `stock_movements` | id, store_id, item_id, lot_id null, kind（receive / reserve / release / consume / waste / adjust）, qty（符号つき）, reason, ref_type, ref_id, actor, occurred_at | **追記のみ**。正本。残高は同じトランザクションで更新し、夜間に台帳から再計算して照合 |
| `recipe_lines` | variant_id, stock_item_id, qty | ドリンク 1 杯の使用量。注文の調理開始で原材料を `consume` |
| `stock_reservations` | id, order_id, expires_at, status（held / consumed / released / expired） | 注文の確定から支払いまでの確保（既定 15 分）。期限切れは worker が戻し、アクセス時にも遅延で戻す |

## 顧客と注文

| 表 | 主な列 | 備考 |
|---|---|---|
| `users` | id, auth_user_id, display_name 🔒, email 🔒, loyalty_points, created_at | 顧客。Better Auth の `auth_user` に結ぶ（JobNavi と同じ） |
| `addresses` | id, user_id, label, area_code, line 🔒, note 🔒 | 宅配先。完了から N か月で消す（設定値） |
| `carts` / `cart_items` | cart: user_id UNIQUE, store_id, fulfillment, version。item: variant_id, qty, options jsonb | 下書き。**変更のたびに `version` を上げる**。チャットも画面も同じカートを操作する |
| `checkout_proposals` | id, cart_id, cart_version, total_lumi, lines jsonb, source（screen / chat）, expires_at, used_at null | 確定ボタンの許可証。カートの版・合計・行ごとの単価（`lines`。0009）・期限に結び付き、どれかが変われば無効（[chat.md](chat.md)）。`source`（0014）は、確定した注文の `orders.source` に写す |
| `orders` | id, public_id, user_id, store_id, status, fulfillment（pickup / delivery）, business_date, subtotal_lumi, delivery_fee_lumi, total_lumi, placed_at, ready_at, completed_at, source（screen / chat）, idempotency_key | `UNIQUE (user_id, idempotency_key)`。`business_date` は店の締めで決め、UTC に依存しない |
| `order_items` | id, order_id, variant_id, name_snapshot, unit_price_lumi, qty, options jsonb, line_total_lumi | **単価と名前のスナップショット**。価格を後で変えても過去の注文は変わらない |
| `order_events` | id, order_id, from_status, to_status, actor_type, actor_id, reason, at | 状態遷移の履歴。配達の所要時間・追跡画面・連絡スレッドの元 |
| `payments` | id, order_id, provider（mock / stripe…）, status（pending / paid / failed / refunded）, amount_lumi, provider_ref, idempotency_key | 模擬は即時または短い遅延で paid |
| `idempotency_keys` | key, user_id, request_hash, response jsonb, created_at | `UNIQUE (user_id, key)`。同じキーで内容が違えば 422。7 日保持（掃除は `IDEMPOTENCY_SWEEP=on` のとき。[order-flow.md](order-flow.md)） |
| `loyalty_ledger` | id, user_id, order_id, points, kind（earn / redeem / expire）, at | 会計 100 ルミごとに 1 点、最後の利用から 12 か月で失効、100 点で無料券（world.md の資料どおり） |

## 配達

| 表 | 主な列 | 備考 |
|---|---|---|
| `delivery_zones` | id, name, area_code, fee_lumi, free_over_lumi null, min_order_lumi, base_minutes, is_suspended | 区画 = 4 エリア（新設）。送料は区画ごとの基本料 + 一定額以上で無料 |
| `zone_travel_minutes` | from_zone_id, to_zone_id, minutes | 区画間の所要時間（新設。距離行列の代わり。割り当ての最寄り提案に使う） |
| `store_zones` | store_id, zone_id | 店がどの区画へ届けるか（店のエリア + 隣接 1 エリア。新設） |
| `delivery_slots` | id, store_id, starts_at, ends_at, capacity, booked | 30 分枠。**確保は条件付き UPDATE（`booked < capacity`）で原子的に** |
| `deliveries` | id, order_id UNIQUE, zone_id, slot_id, courier_id null, status, pin_hash, pin_attempts, pin_expires_at, picked_up_at, delivered_at, failure_reason null | 有効な割り当ては 1 注文に 1 件。暗証コードは 4 桁・ハッシュで保存・5 回で凍結・完了か 24 時間で失効 |
| `couriers` | staff_id, store_id, vehicle（新設: 浮上スクーター）, is_on_duty | 配達員は `staff_accounts.role = 'courier'` |

## スタッフ

| 表 | 主な列 | 備考 |
|---|---|---|
| `staff_accounts` | id, store_id null, role（staff / courier / manager）, name, email, password_hash（argon2） | manager は store_id が null なら全店 |
| `staff_sessions` | token_hash, staff_id, expires_at | 平文のトークンは保存しない |
| `customer_view_log` | id, view_id, staff_id, kind（list / customer）, segment, pseudonym_id null, reason, at | 個別の顧客を見た記録。**追記のみ**（トリガーと権限で拒否） |

## チャット・連絡・お知らせ

| 表 | 主な列 | 備考 |
|---|---|---|
| `chat_threads` | id, user_id, store_id null, created_at | 他人のスレッドは 404 |
| `chat_messages` | id, thread_id, role, content 🔒, created_at | 保存期間と削除の対象 |
| `chat_tool_calls` | id, thread_id, name, args jsonb, result_summary, cart_version_before / after, at | 監査。ツールの呼び出しと、カートの差分を記録 |
| `order_messages` | id, order_id, sender_type（customer / store / courier）, sender_staff_id null, body 🔒, client_id, created_at | 注文ごとの連絡。`UNIQUE (order_id, sender_type, client_id)` で、同じ送信のやり直しを 1 件にする。200 文字まで。保存期間のあとに消す |
| `notifications` | id, customer_id / store_id / courier_id（どれか 1 つ）, order_id, kind, event_id / message_id（どちらか 1 つ）, created_at, read_at null | アプリ内のお知らせ。同じ出来事で、同じ相手に 1 件だけ（一意索引） |

## 分析（読み取り専用）

`analytics` スキーマに、日次集計表（`daily_store_item_sales`・`daily_store_hourly`・`daily_stock_levels`・`daily_delivery_stats`・`customer_rfm`・`customer_orders`）と、仮名 ID の対応を置く。詳細は [analytics.md](analytics.md)。

## DB のロール

台帳（`stock_movements`・`order_events`・`loyalty_ledger`・`customer_view_log`）を、アプリの不具合や SQL の混入から守るため、アプリは表の所有者ではないロールで動く（マイグレーション 0012）。

| ロール | 使うもの | できること |
|---|---|---|
| 所有者（Compose では `shoporder`） | `migrate`・`seed`・`analytics-build` | すべて |
| `shop_order_app`（ログイン不可） | API・worker・`reconcile`（環境変数 `DB_ROLE=shop_order_app`） | `public` の表の読み書き。台帳は読むことと足すことだけ（UPDATE・DELETE・TRUNCATE・トリガーの停止はできない）。`analytics` は読むだけで、`customer_pseudonyms` は読めない。`schema_migrations` は触れない |

- 表を足すマイグレーションは、`shop_order_app` への `GRANT` も書く（既定では何も許されない）。忘れると `TestAppRoleCanReachEveryTable` が落ちる。
- 0012 を流すユーザーには `CREATEROLE` が要る。
- **限界:** `DB_ROLE` は、所有者の接続のまま権限だけを落とす。その接続で任意の SQL を流せると、`SET ROLE` で所有者に戻れる。本番では、所有者とは別のログインユーザーを作って `GRANT shop_order_app` だけを付け、API・worker の `DATABASE_URL` をそのユーザーにする（パスワードは秘密なので、マイグレーションには書かない）。

## 制約のまとめ（DB で守る）

- 在庫の `on_hand >= 0` と `reserved <= on_hand`、`stock_movements` は更新・削除しない（トリガーと、上のロールの権限で拒否）。
- 1 注文に 1 件の配達（`deliveries.order_id UNIQUE`）、1 利用者に 1 つのカート、`orders` の冪等キー。
- `delivery_slots.booked <= capacity`、`business_date` は NOT NULL。
- 状態遷移はアプリが表で検査し、`order_events` へ記録する。許されない遷移は 409。

## 状態（2026-11-21 に実装。その後の変更に合わせて更新）

マイグレーションごとに足した表（2026-12-26 に SQL を読んで確認）:

| 番号 | 足した表 |
|---|---|
| 0001 | `areas` `stores` `store_closures` `menu_items` `menu_variants` |
| 0002（P1） | `stock_items` `recipe_lines` `stock_balances` `stock_movements` |
| 0003（P1） | `users` `carts` `cart_items` `checkout_proposals` `staff_accounts` `staff_sessions` `staff_login_attempts` |
| 0004（P1） | `orders` `order_items` `order_events` `payments` `idempotency_keys` `stock_reservations` `stock_reservation_lines` `store_order_counters` `loyalty_ledger` |
| 0005（配達） | `delivery_zones` `zone_travel_minutes` `store_zones` `delivery_slots` `couriers` `addresses` `deliveries` |
| 0006（分析。`analytics` スキーマ） | `daily_store_summary` `daily_store_item_sales` `daily_store_hourly` `daily_stock_levels` `daily_stock_waste` `customer_pseudonyms` `customer_rfm` `customer_monthly` `build_state` |
| 0007（チャット） | `chat_threads` `chat_messages` `chat_tool_calls` `chat_usage` |
| 0013（宅配の分析。`analytics` スキーマ） | `daily_delivery_stats` `daily_delivery_slots` |
| 0015・0016（連絡・お知らせ） | `order_messages` `notifications` |
| 0017（個別の顧客） | `customer_view_log`、`analytics.customer_orders` |

**未実装:** `option_groups`・`options`・`allergens`・`store_menu`・`stock_lots`（設計の「最初から入れる」はしていない）。

設計から変えた点（理由つき）:

- **`menu_items`:** `is_seasonal`・`available_from / until` は持たない。季節の期間は `season_from`・`season_to`（`MM-DD`。毎年）、1 日の販売時間帯は `sold_from`・`sold_until`。アレルゲンは `allergens`（`text[]`）の列に、並び順は `sort` に持つ。
- **ロットは持たない（未実装）。** `stock_lots` も、`stock_balances` / `stock_movements` の `lot_id` 列も作っていない（今回の範囲外。FEFO・賞味期限・ロット別の原価は、入れるときに新しいマイグレーションで足す）。`stock_balances` の PK は `(store_id, item_id)`。`stock_items.shelf_life_days` も無い。
- **`stock_movements`:** 符号つきの数量（reserve +n / release −n / consume −n〔on_hand と reserved の両方から引く〕/ receive +n / waste −n / adjust ±n）。`kind` ごとの符号を `CHECK` で守る。`on_hand = Σ(receive, consume, waste, adjust)`、`reserved = Σ(reserve, release, consume)`。`ref_id` は `text`（注文は `public_id`）、`actor` は `customer:<id>` / `staff:<id>` / `system` / `seed`。
- **追記のみのトリガー**（`stock_movements`・`order_events`・`customer_view_log`）は、UPDATE を常に拒否し、DELETE はセッション設定 `shop_order.allow_ledger_reset = 'on'` のときだけ通す（`api seed --reset` 用。トランザクションの中だけ有効）。関数は `shop_order_forbid_ledger_change`（0002 では `oasis_` の名前で作り、0008 で本体と名前を替えた。適用済みの 0002・0004 は書き換えていない）。**TRUNCATE のトリガーは作っていない**（マイグレーション実行器が `TRUNCATE` の語を含む SQL を拒否するため）。
- **`orders`:** `pickup_no` は全注文で NOT NULL（宅配も同じ採番を使う想定）。`status` の CHECK は、宅配の状態も含めた全 12 状態（店頭の注文は 7 状態、宅配の注文は宅配の状態も通る）。`paid_at` `accepted_at` `ready_at` `completed_at` `cancelled_at` `cancel_reason` を持つ。確保の期限は `orders` ではなく `stock_reservations.expires_at`。
- **`order_items`:** 品名の写しは `name`（`name_snapshot` ではない）。`size`・`temperature` の写しも持つ。`options jsonb` は持たない（オプションは未実装）。
- **`payments`:** `idempotency_key` 列は持たない（冪等は注文の確定のキーだけ。決済・状態変更の冪等キーは、本物の決済を入れるとき〔P6〕に足す）。
- **`idempotency_keys`:** `response` は NULL 可（先にキーだけ取り、同じトランザクションの最後に入れる）。
- **`checkout_proposals.id` は uuid**（`gen_random_uuid()`）。**`cart_items`** に `added_at`（表示順）を足し、`options jsonb` は持たない（オプションは未実装）。
- **`staff_login_attempts`** を足した（レート制限用。email の SHA-256・接続元の IP の SHA-256〔0010。IPv4 は総当たりで戻せるので、匿名ではない〕・時刻だけ。worker が 1 日で消す）。`staff_accounts.email` は小文字の CHECK つき。
- **`carts`:** `address_id`・`slot_id`（宅配の住所と時間枠。宅配のときだけ入る）を足した。
- **`delivery_zones`:** `suspended_at`（砂嵐で止めた時刻）を足した。
- **`deliveries`:** 設計の列のほかに、`store_id`、`attempt`（再配達で増える）、注文時の住所の写し（`address_label`・`address_line` 🔒・`address_note` 🔒。住所を消しても、配達中の注文の届け先は変わらない）、`pin_nonce`（暗証コードの平文を持たないための乱数）、`assigned_at`・`departed_at`・`failed_at` を持つ。
- **`couriers`:** `zone_id`（最後にいた区画。最寄りの提案に使う）を足した。
- **`chat_threads`:** `store_id` は NOT NULL（店を必須にして固定する。[chat.md](chat.md)「状態」）。`last_activity_at`（保存期間の起点）と `busy_until`（1 スレッド 1 ターンの貸し出し）を足した。
- **`chat_messages`:** `cards` 🔒（サーバーがツールの結果から作ったカード）と `guard`（ガードが拒否・置き換えた理由のコード）を足した。
- **`chat_tool_calls`:** `message_id`・`tool_call_id`（スレッドの中で UNIQUE。同じ呼び出しを 2 回実行しない）・`status`（`ok` / `error` / `rejected`）・`result` 🔒 を足した。`args` も 🔒。
- **`analytics` の表:** 設計の一覧に無い `daily_store_summary`・`daily_stock_waste`・`daily_delivery_slots`・`customer_monthly`・`build_state` を足した（使い道は [metrics.md](metrics.md)「集計表と指標の対応」）。
- 外部キーはすべて `ON DELETE RESTRICT`。`api seed --reset` は、子から親へ（台帳は上の設定のうえで）消す。
