package main

// 設計の既定の数字（docs/order-flow.md・docs/api.md）。実測ではなく、設計で決めた値。

import "time"

const (
	maxLines               = 30     // 1 注文の行（品の種類）の上限
	maxQty                 = 20     // 1 行の数量の上限
	maxTotalLumi           = 30_000 // 1 注文の品の小計の上限（ルミ）
	idempotencyKeyMin      = 8
	idempotencyKeyMax      = 64
	maxUnpaidOrders        = 2   // 1 人が同時に持てる、未払い（placed）の注文の数。超えたら 409
	reasonMax              = 200 // 取消し・調整の理由の文字数
	contactMaxChars        = 200 // 注文ごとの連絡 1 通の文字数（コードポイント。order_messages の CHECK と同じ）
	contactMaxPerMinute    = 10  // 1 つの注文に、同じ側（顧客・店・配達員）から 1 分に送れる連絡の数
	noticeListLimit        = 30  // お知らせの一覧に出す件数（新しい順）
	customerViewPage       = 10  // 顧客の一覧の 1 回分
	customerViewLogPage    = 50  // 操作履歴の 1 回分
	loginMaxFailures       = 5   // email ごとに、この窓の中で許す失敗の回数（超えたら 429）
	loginMaxPerIP          = 30  // 接続元（IP）ごとの、同じ窓の上限（email を変えながらの総当たり。店の全員が同じ IP でも足りる数）
	loginMaxTotal          = 300 // 全体の、同じ窓の上限（IP も変えながらの総当たり。超えると、窓が過ぎるまでスタッフの新しいログインが全員止まる）
	loyaltyLumiPerPoint    = 100 // 会計 100 ルミごとに 1 点
	staffOrderListLimit    = 200
	customerOrderListLimit = 50
	expireBatch            = 100      // expireStale が 1 回で戻す件数の上限
	bodyMaxBytes           = 64 << 10 // 本文の上限（バイト）。いちばん大きい正しい本文は、チャットの発話（500 文字。すべてエスケープで書いて約 6 KB）
	txRetries              = 3        // デッドロック（40P01）・直列化失敗（40001）の再試行の回数
)

const (
	proposalTTL     = 10 * time.Minute // 確定の許可証の有効期間
	reservationTTL  = 15 * time.Minute // 確定から支払いまでの在庫の確保の期間
	staffSessionTTL = 12 * time.Hour
	loginWindow     = 15 * time.Minute
	customerViewTTL = 60 * time.Minute // 理由を選んで開いた、顧客の一覧の有効期間
)
