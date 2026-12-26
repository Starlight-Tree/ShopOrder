package main

// アプリ内のお知らせ（docs/order-flow.md「通知」）。注文の履歴・連絡と同じトランザクションで書く（取り消された処理では、お知らせも残らない）。
// 文は持たない（種類だけ。画面が文にする）。住所・品名・連絡の本文は入れない。30 日で worker が消す（sweep.go）。

import (
	"slices"
	"time"
)

// recipient はお知らせの宛先（ちょうど 1 つ）。column は、下の 3 つの列名だけ。店の宛先は店で 1 つ（だれかが読めば既読）。
type recipient struct {
	column string
	id     int
}

func toCustomer(userID int) recipient { return recipient{"customer_id", userID} }
func toStore(storeID int) recipient   { return recipient{"store_id", storeID} }
func toCourier(staffID int) recipient { return recipient{"courier_id", staffID} }

// notice は 1 件のお知らせ。eventID（注文の履歴）か messageID（連絡）の、どちらか 1 つがもとになる。
type notice struct {
	to                 recipient
	kind               string
	orderID            int
	eventID, messageID *int
	at                 time.Time
}

// notifier はお知らせの送り先の差し替え口（docs/decisions/0005）。既定はアプリ内だけ。注文の処理のトランザクションの中で呼ぶので、
// 外へ送る実装を足すときは、commit の後に送る形にする（取り消された処理の知らせを送らないため。承認が先。P6）。
type notifier interface {
	notify(t *tx, n notice)
}

type inAppNotifier struct{}

func (inAppNotifier) notify(t *tx, n notice) {
	t.exec("INSERT INTO notifications ("+n.to.column+", order_id, kind, event_id, message_id, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING",
		n.to.id, n.orderID, n.kind, n.eventID, n.messageID, n.at)
}

func getNotifier() notifier {
	switch provider("NOTIFIER") {
	default:
		return inAppNotifier{}
	}
}

// ---- 作る ----

// eventKinds は状態の変化 → 宛先ごとのお知らせの種類（空は、作らない）。引数は、注文の履歴の 1 行と同じ。
// 担当の割り当て（assigned）は、ここでは作らない（配達員の列を書いたあとに、doAssign が作る）。
func eventKinds(from *string, to, fulfillment, actorType string, reason *string) (customer, store, courier string) {
	was := ""
	if from != nil {
		was = *from
	}
	switch to {
	case "accepted", "preparing":
		customer = to
	case "ready":
		customer = to
		if was == "delivery_failed" {
			customer = "redelivery"
		}
	case "picked_up", "delivering", "delivered":
		customer, store = to, to
	case "delivery_failed":
		customer, store = to, to
		if reason != nil && *reason == "absent" {
			customer, store = "delivery_absent", "delivery_absent"
		}
	case "completed":
		if fulfillment == "pickup" { // 宅配は、直前の delivered で知らせている
			customer = to
		}
	case "cancelled":
		if actorType != "customer" {
			customer = to
		} else if was != "placed" { // 支払い前の注文は、店に見えていない
			store = to
		}
		if was == "assigned" {
			courier = to
		}
	}
	return
}

// notifyOrderEvent は注文の履歴の 1 行から、お知らせを作る。
func notifyOrderEvent(t *tx, orderID, eventID int, from *string, to, actorType string, reason *string, now time.Time) {
	if slices.Contains([]string{"placed", "paid", "assigned"}, to) {
		return
	}
	o := t.one("SELECT o.user_id, o.store_id, o.fulfillment, d.courier_id FROM orders o LEFT JOIN deliveries d ON d.order_id = o.id WHERE o.id = $1", orderID)
	customer, store, courier := eventKinds(from, to, o.s("fulfillment"), actorType, reason)
	send := func(kind string, to recipient) {
		if kind != "" {
			getNotifier().notify(t, notice{to: to, kind: kind, orderID: orderID, eventID: &eventID, at: now})
		}
	}
	send(customer, toCustomer(o.i("user_id")))
	send(store, toStore(o.i("store_id")))
	if courier != "" {
		send(courier, toCourier(o.i("courier_id")))
	}
}

// ---- 読む・既読にする（宛先は、呼ぶ側がセッションから決める）----

type noticeOrderRef struct {
	PublicID    string `json:"public_id"`
	PickupNo    int    `json:"pickup_no"`
	Fulfillment string `json:"fulfillment"`
}

type noticeOut struct {
	ID    int            `json:"id"`
	Kind  string         `json:"kind"`
	At    string         `json:"at"`
	Read  bool           `json:"read"`
	Order noticeOrderRef `json:"order"`
}

type unreadMessagesOut struct {
	PublicID string `json:"public_id"`
	Count    int    `json:"count"`
}

type noticesOut struct {
	Unread         int                 `json:"unread"`
	Items          []noticeOut         `json:"items"`
	UnreadMessages []unreadMessagesOut `json:"unread_messages"` // 連絡の未読がある注文だけ
}

func unreadNotices(t *tx, to recipient) int {
	return t.one("SELECT count(*) AS n FROM notifications WHERE "+to.column+" = $1 AND read_at IS NULL", to.id).i("n")
}

func listNotices(t *tx, to recipient) noticesOut {
	out := noticesOut{Unread: unreadNotices(t, to), Items: []noticeOut{}, UnreadMessages: []unreadMessagesOut{}}
	for _, r := range t.all("SELECT n.id, n.kind, n.created_at, n.read_at, o.public_id, o.pickup_no, o.fulfillment FROM notifications n JOIN orders o ON o.id = n.order_id "+
		"WHERE n."+to.column+" = $1 ORDER BY n.id DESC LIMIT $2", to.id, noticeListLimit) {
		out.Items = append(out.Items, noticeOut{ID: r.i("id"), Kind: r.s("kind"), At: isoTime(r.t("created_at")), Read: !r.isNull("read_at"),
			Order: noticeOrderRef{PublicID: r.s("public_id"), PickupNo: r.i("pickup_no"), Fulfillment: r.s("fulfillment")}})
	}
	for _, r := range t.all("SELECT o.public_id, count(*) AS n FROM notifications n JOIN orders o ON o.id = n.order_id "+
		"WHERE n."+to.column+" = $1 AND n.read_at IS NULL AND n.message_id IS NOT NULL GROUP BY o.public_id ORDER BY max(n.id) DESC", to.id) {
		out.UnreadMessages = append(out.UnreadMessages, unreadMessagesOut{PublicID: r.s("public_id"), Count: r.i("n")})
	}
	return out
}

// readNotices は自分宛ての、upTo までの未読を既読にして、残りの未読の数を返す。publicID があれば、その注文の分だけ
// （ほかの人の注文・無い注文でも、1 件も変わらないだけで、答えは同じ）。
func readNotices(to recipient, upTo int64, publicID *string) int {
	return withRetry(func() int { // 店の 2 人が同時に押すと、行のロックを逆の順で待ち合うことがある
		return inTx(func(t *tx) int {
			t.exec("UPDATE notifications SET read_at = $1 WHERE "+to.column+" = $2 AND read_at IS NULL AND id <= $3 "+
				"AND ($4::text IS NULL OR order_id = (SELECT id FROM orders WHERE public_id = $4::text))", utcNow(), to.id, upTo, publicID)
			return unreadNotices(t, to)
		})
	})
}
