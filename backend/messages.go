package main

// 注文ごとの連絡（お客さま・店・担当の配達員。docs/api.md）。注文の状態の履歴と、時刻の順に 1 本で見せる。
//   - 見られるのは、注文した顧客・その店・いま担当中の配達員だけ。ほかは 404（担当を外れた・届け終わった配達員も）
//   - 本文は個人情報。ログには出さない（件数だけ）。応答に、顧客の氏名・users.id・店のだれが書いたか・配達員の ID を入れない
//   - 注文が終わって CONTACT_RETENTION_DAYS 日で、worker が行ごと消す。期限を過ぎた連絡は、消える前でも返さない

import (
	"sort"
	"time"
)

// checkStartupContact は起動時の検査（お知らせの送り先と、連絡の保存期間）。
func checkStartupContact() {
	getNotifier()
	contactRetentionDays()
}

// threadViewer は連絡を見る側。side は order_messages.sender_type と同じ（customer / store / courier）。
type threadViewer struct {
	side    string
	id      int  // 顧客の users.id か、スタッフ・配達員の staff_accounts.id
	storeID *int // スタッフ・配達員の店（nil は全店の店長）
}

type threadEventOut struct {
	Type   string `json:"type"` // event
	Status string `json:"status"`
	At     string `json:"at"`
}

type messageOut struct {
	Type string  `json:"type"` // message
	ID   int     `json:"id"`
	From string  `json:"from"`
	Mine bool    `json:"mine"`
	Name *string `json:"name"`
	Body string  `json:"body"`
	At   string  `json:"at"`
}

type threadOut struct {
	Items        []any   `json:"items"` // threadEventOut か messageOut
	CanSend      bool    `json:"can_send"`
	Blocked      *string `json:"blocked"`
	VisibleUntil *string `json:"visible_until"`
	MaxLength    int     `json:"max_length"`
}

func contactRetention() time.Duration { return time.Duration(contactRetentionDays()) * 24 * time.Hour }

// openThread は、その人が見られる注文（連絡の行は読まない）。見られなければ 404。
func openThread(t *tx, v threadViewer, publicID string) row {
	o := t.one("SELECT o.id, o.user_id, o.store_id, o.status, o.fulfillment, s.name AS store_name, COALESCE(o.completed_at, o.cancelled_at) AS closed_at, "+
		"d.courier_id, COALESCE(d.status = ANY($2), false) AS on_delivery, (SELECT max(created_at) FROM order_messages WHERE order_id = o.id) AS last_at "+
		"FROM orders o JOIN stores s ON s.id = o.store_id LEFT JOIN deliveries d ON d.order_id = o.id WHERE o.public_id = $1", publicID, activeStatuses)
	allowed := false
	if o != nil {
		sameStore := v.storeID != nil && *v.storeID == o.i("store_id")
		switch v.side {
		case "customer":
			allowed = o.i("user_id") == v.id
		case "store":
			allowed = v.storeID == nil || sameStore
		case "courier":
			allowed = o.b("on_delivery") && o.i("courier_id") == v.id && sameStore
		}
	}
	if !allowed {
		fail(404, "not_found")
	}
	return o
}

// threadBlocked は送れない理由（送れるなら nil）。
func threadBlocked(status string) *string {
	switch status {
	case "placed":
		return ptr("unpaid")
	case "completed", "cancelled":
		return ptr("closed")
	}
	return nil
}

// threadExpired は保存期間を過ぎたか。終わった注文は終わった時刻から、終わっていない注文は最後の連絡から数える。
func threadExpired(o row, now time.Time) bool {
	from := o.tN("closed_at")
	if from == nil {
		from = o.tN("last_at")
	}
	return from != nil && !from.After(now.Add(-contactRetention()))
}

const messageSelect = "SELECT m.id, m.sender_type, m.sender_staff_id, m.body, m.created_at, a.name AS courier_name " +
	"FROM order_messages m LEFT JOIN staff_accounts a ON a.id = m.sender_staff_id AND m.sender_type = 'courier' WHERE m.order_id = $1 "

// threadMessages は注文の連絡（古い順）。期限を過ぎていれば、まだ消えていなくても、無いものとして扱う。
func threadMessages(t *tx, o row, now time.Time) []row {
	if threadExpired(o, now) {
		return nil
	}
	return t.all(messageSelect+"ORDER BY m.id", o.i("id"))
}

func messageView(v threadViewer, o, m row) messageOut {
	from := m.s("sender_type")
	out := messageOut{Type: "message", ID: m.i("id"), From: from, Mine: from == v.side, Body: m.s("body"), At: isoTime(m.t("created_at"))}
	switch from {
	case "store":
		out.Name = ptr(o.s("store_name"))
	case "courier":
		out.Name = ptr(m.s("courier_name"))
		out.Mine = out.Mine && m.i("sender_staff_id") == v.id // 付け替えの前の担当が書いた分は、自分のではない
	}
	return out
}

// readThread は状態の履歴と連絡を、時刻の順に 1 本で返す（同じ時刻なら、状態が先）。
func readThread(v threadViewer, publicID string) threadOut {
	now := utcNow()
	return inTx(func(t *tx) threadOut {
		o := openThread(t, v, publicID)
		type entry struct {
			at   time.Time
			item any
		}
		var entries []entry
		for _, e := range t.all("SELECT to_status, at FROM order_events WHERE order_id = $1 ORDER BY id", o.i("id")) {
			status := e.s("to_status")
			if status == "completed" && o.s("fulfillment") == "delivery" { // 宅配は、直前の delivered と同じ出来事
				continue
			}
			entries = append(entries, entry{e.t("at"), threadEventOut{Type: "event", Status: status, At: isoTime(e.t("at"))}})
		}
		for _, m := range threadMessages(t, o, now) {
			entries = append(entries, entry{m.t("created_at"), messageView(v, o, m)})
		}
		sort.SliceStable(entries, func(i, j int) bool { return entries[i].at.Before(entries[j].at) })
		out := threadOut{Items: []any{}, Blocked: threadBlocked(o.s("status")), MaxLength: contactMaxChars}
		for _, e := range entries {
			out.Items = append(out.Items, e.item)
		}
		out.CanSend = out.Blocked == nil
		if closed := o.tN("closed_at"); closed != nil {
			out.VisibleUntil = ptr(isoTime(closed.Add(contactRetention())))
		}
		return out
	})
}

// sendMessage は連絡を 1 件足して、相手にお知らせを作る。同じ client_id のやり直しは、前に送った 1 件を返す（created=false）。
func sendMessage(v threadViewer, publicID, clientID, body string) (out messageOut, created bool) {
	withTx(func(t *tx) {
		// 注文の行を先に押さえて、次の文で今の状態を読む（取消し・担当の付け替えとすれ違わない。やり直しと件数の上限も、ここで 1 件ずつになる）
		t.one("SELECT 1 FROM orders WHERE public_id = $1 FOR UPDATE", publicID)
		o := openThread(t, v, publicID)
		now, orderID := utcNow(), o.i("id")
		if threadExpired(o, now) { // 期限を過ぎて隠れている連絡が、新しい 1 件で、また見えるようにしない
			deleteMessages(t, []int{orderID}, now)
		}
		if sent := t.one(messageSelect+"AND m.sender_type = $2 AND m.client_id = $3", orderID, v.side, clientID); sent != nil {
			out = messageView(v, o, sent)
			return
		}
		if threadBlocked(o.s("status")) != nil {
			fail(409, "thread_closed")
		}
		if t.one("SELECT count(*) AS n FROM order_messages WHERE order_id = $1 AND sender_type = $2 AND created_at > $3", orderID, v.side, now.Add(-time.Minute)).i("n") >= contactMaxPerMinute {
			fail(429, "too_many_messages")
		}
		var staffID *int
		if v.side != "customer" {
			staffID = &v.id
		}
		id := t.one("INSERT INTO order_messages (order_id, sender_type, sender_staff_id, body, client_id, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
			orderID, v.side, staffID, body, clientID, now).i("id")
		send := func(to recipient) {
			getNotifier().notify(t, notice{to: to, kind: "message_" + v.side, orderID: orderID, messageID: &id, at: now})
		}
		if v.side != "customer" {
			send(toCustomer(o.i("user_id")))
		}
		if v.side != "store" {
			send(toStore(o.i("store_id")))
		}
		if v.side != "courier" && o.b("on_delivery") { // 配達員には、担当中のときだけ
			send(toCourier(o.i("courier_id")))
		}
		out, created = messageView(v, o, t.one(messageSelect+"AND m.id = $2", orderID, id)), true
	})
	return
}

// ---- 保存期間 ----

// deleteMessages は注文の、期限を過ぎた連絡を、そのお知らせごと消す（子から親へ）。消した連絡の数を返す。
func deleteMessages(t *tx, orderIDs []int, now time.Time) int {
	cutoff := now.Add(-contactRetention())
	t.exec("DELETE FROM notifications WHERE message_id IN (SELECT id FROM order_messages WHERE order_id = ANY($1) AND created_at <= $2)", orderIDs, cutoff)
	return int(t.exec("DELETE FROM order_messages WHERE order_id = ANY($1) AND created_at <= $2", orderIDs, cutoff))
}

// purgeExpiredMessages は保存期間を過ぎた注文の連絡を、全部消す（1 回に limit 件の注文まで）。消した連絡の数を返す。ほかが触っている注文は、次の巡回に回す。
func purgeExpiredMessages(limit int) int {
	now := utcNow()
	n := inTx(func(t *tx) int {
		var ids []int
		for _, r := range t.all("SELECT o.id FROM orders o JOIN (SELECT order_id, max(created_at) AS last_at FROM order_messages GROUP BY order_id) m ON m.order_id = o.id "+
			"WHERE COALESCE(o.completed_at, o.cancelled_at, m.last_at) <= $1 ORDER BY o.id LIMIT $2 FOR UPDATE OF o SKIP LOCKED", now.Add(-contactRetention()), limit) {
			ids = append(ids, r.i("id"))
		}
		if len(ids) == 0 {
			return 0
		}
		return deleteMessages(t, ids, now)
	})
	if n > 0 {
		logf("保存期間を過ぎた連絡を %d 件、削除しました", n)
	}
	return n
}
