package main

// 個別の顧客（全店の店長だけ。docs/analytics.md）。理由を選んで区分の一覧を開き、1 人の 90 日の注文を見る。
//   - 出すのは仮名 ID だけ。読むのは analytics の customer_rfm・customer_orders だけ（orders・users・customer_pseudonyms は読まない）
//   - 一覧を開いたとき（list）と、1 人を開くたび（customer）に、操作履歴（customer_view_log。追記のみ）へ 1 行足す。読み直し・次の 10 人では足さない
//   - 人数を隠している区分は開けない（一覧を数えれば、隠した人数が分かるため）。開いたあとに隠れたときも同じ

import (
	"encoding/json"
	"time"
)

var viewReasons = []string{"inquiry", "suggestion", "improvement"} // 顧客を見る理由（文は画面が持つ）

type customerRowOut struct {
	ID            string  `json:"id"` // 仮名 ID
	LastOrderDate string  `json:"last_order_date"`
	Orders        int     `json:"orders"`
	SpendLumi     int     `json:"spend_lumi"`
	FavoriteStore *string `json:"favorite_store"`
}

type customerViewOut struct {
	ID        string           `json:"id"`
	Segment   string           `json:"segment"`
	Label     string           `json:"label"`
	Reason    string           `json:"reason"`
	Customers int              `json:"customers"`
	Offset    int              `json:"offset"`
	Limit     int              `json:"limit"`
	Items     []customerRowOut `json:"items"`
}

type favoriteItemOut struct {
	Name string `json:"name"`
	Qty  int    `json:"qty"`
}

type customerItemOut struct {
	Name        string `json:"name"`
	Size        string `json:"size"`
	Temperature string `json:"temperature"`
	Qty         int    `json:"qty"`
}

type customerOrderOut struct {
	Date        string            `json:"date"`
	Store       string            `json:"store"`
	Fulfillment string            `json:"fulfillment"`
	TotalLumi   int               `json:"total_lumi"`
	Items       []customerItemOut `json:"items"`
}

type customerSeenOut struct {
	At     string `json:"at"`
	Staff  string `json:"staff"`
	Reason string `json:"reason"`
}

type customerDetailOut struct {
	ID            string             `json:"id"`
	ViewID        string             `json:"view_id"`
	Segment       string             `json:"segment"`
	Label         string             `json:"label"`
	Reason        string             `json:"reason"`
	AsOf          string             `json:"as_of"`
	LastOrderDate string             `json:"last_order_date"`
	RecencyDays   int                `json:"recency_days"`
	Orders        int                `json:"orders"`
	SpendLumi     int                `json:"spend_lumi"`
	FavoriteItem  *favoriteItemOut   `json:"favorite_item"`
	History       []customerOrderOut `json:"history"`
	Views         []customerSeenOut  `json:"views"`
}

type customerViewLogRowOut struct {
	ID         int     `json:"id"`
	At         string  `json:"at"`
	Staff      string  `json:"staff"`
	Kind       string  `json:"kind"`
	Segment    string  `json:"segment"`
	Label      string  `json:"label"`
	CustomerID *string `json:"customer_id"`
	Reason     string  `json:"reason"`
}

type customerViewLogOut struct {
	Items      []customerViewLogRowOut `json:"items"`
	NextBefore *int                    `json:"next_before"`
}

// openSegment は開ける区分の人数。隠している区分・0 人の区分は 409。
func openSegment(t *tx, segment string) int {
	shown, _, _ := customerCounts(t)
	if shown[segment] == nil || *shown[segment] == 0 {
		fail(409, "segment_hidden")
	}
	return *shown[segment]
}

// customerView は、その人が理由を選んで開いた一覧（list の行）。ほかの人の・無いものは 404、開いて 60 分を過ぎたものは 409。
func customerView(t *tx, staffID int, viewID string, now time.Time) row {
	v := t.one("SELECT segment, reason, at FROM customer_view_log WHERE view_id = $1 AND kind = 'list' AND staff_id = $2", viewID, staffID)
	if v == nil {
		fail(404, "not_found")
	}
	if !v.t("at").Add(customerViewTTL).After(now) {
		fail(409, "view_expired")
	}
	return v
}

// lastUsed は、同じ数のときに新しく使った方を選ぶための並び（日付と、その日の何件目か）。
const lastUsed = "max(c.business_date + make_interval(secs => c.seq))"

// customerPage は区分の顧客（最後の注文が新しい順）の、offset からの 1 回分。
func customerPage(t *tx, viewID, segment, reason string, offset int) customerViewOut {
	out := customerViewOut{ID: viewID, Segment: segment, Label: segmentLabels[segment], Reason: reason, Customers: openSegment(t, segment),
		Offset: offset, Limit: customerViewPage, Items: []customerRowOut{}}
	for _, r := range t.all("SELECT r.pseudonym_id, r.last_order_date, r.orders, r.spend_lumi, "+
		"(SELECT c.store_name FROM analytics.customer_orders c WHERE c.pseudonym_id = r.pseudonym_id GROUP BY c.store_id, c.store_name ORDER BY count(*) DESC, "+lastUsed+" DESC LIMIT 1) AS favorite_store "+
		"FROM analytics.customer_rfm r WHERE r.segment = $1 ORDER BY r.last_order_date DESC, r.spend_lumi DESC, r.pseudonym_id LIMIT $2 OFFSET $3", segment, customerViewPage, offset) {
		out.Items = append(out.Items, customerRowOut{ID: r.s("pseudonym_id"), LastOrderDate: r.date("last_order_date").String(), Orders: r.i("orders"),
			SpendLumi: r.i("spend_lumi"), FavoriteStore: r.sN("favorite_store")})
	}
	return out
}

func logCustomerView(t *tx, viewID string, staffID int, kind, segment string, pseudonymID *string, reason string, now time.Time) {
	t.exec("INSERT INTO customer_view_log (view_id, staff_id, kind, segment, pseudonym_id, reason, at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
		viewID, staffID, kind, segment, pseudonymID, reason, now)
}

func openCustomerView(staffID int, segment, reason string) customerViewOut {
	return inTx(func(t *tx) customerViewOut {
		out := customerPage(t, newUUIDv4(), segment, reason, 0)
		logCustomerView(t, out.ID, staffID, "list", segment, nil, reason, utcNow())
		return out
	})
}

func readCustomerView(staffID int, viewID string, offset int) customerViewOut {
	return inTx(func(t *tx) customerViewOut {
		v := customerView(t, staffID, viewID, utcNow())
		return customerPage(t, viewID, v.s("segment"), v.s("reason"), offset)
	})
}

// readCustomer は 1 人の 90 日の注文。開くたびに、操作履歴へ 1 行足す（区分に入っていない ID は 404 で、足さない）。
func readCustomer(staffID int, viewID, pseudonymID string) customerDetailOut {
	now := utcNow()
	return inTx(func(t *tx) customerDetailOut {
		v := customerView(t, staffID, viewID, now)
		segment, reason := v.s("segment"), v.s("reason")
		openSegment(t, segment)
		c := t.one("SELECT last_order_date, recency_days, orders, spend_lumi, as_of FROM analytics.customer_rfm WHERE pseudonym_id = $1 AND segment = $2", pseudonymID, segment)
		if c == nil {
			fail(404, "not_found")
		}
		logCustomerView(t, viewID, staffID, "customer", segment, &pseudonymID, reason, now)
		out := customerDetailOut{ID: pseudonymID, ViewID: viewID, Segment: segment, Label: segmentLabels[segment], Reason: reason, AsOf: c.date("as_of").String(),
			LastOrderDate: c.date("last_order_date").String(), RecencyDays: c.i("recency_days"), Orders: c.i("orders"), SpendLumi: c.i("spend_lumi"),
			History: []customerOrderOut{}, Views: []customerSeenOut{}}
		if f := t.one("SELECT i ->> 'name' AS name, sum((i ->> 'qty')::int) AS qty FROM analytics.customer_orders c CROSS JOIN LATERAL jsonb_array_elements(c.items) i "+
			"WHERE c.pseudonym_id = $1 GROUP BY 1 ORDER BY 2 DESC, "+lastUsed+" DESC, 1 LIMIT 1", pseudonymID); f != nil {
			out.FavoriteItem = &favoriteItemOut{Name: f.s("name"), Qty: f.i("qty")}
		}
		for _, r := range t.all("SELECT business_date, store_name, fulfillment, total_lumi, items::text AS items FROM analytics.customer_orders "+
			"WHERE pseudonym_id = $1 ORDER BY business_date DESC, seq DESC", pseudonymID) {
			o := customerOrderOut{Date: r.date("business_date").String(), Store: r.s("store_name"), Fulfillment: r.s("fulfillment"), TotalLumi: r.i("total_lumi")}
			if err := json.Unmarshal([]byte(r.s("items")), &o.Items); err != nil {
				panic("品目を読めません")
			}
			out.History = append(out.History, o)
		}
		for _, r := range t.all("SELECT l.at, a.name AS staff, l.reason FROM customer_view_log l JOIN staff_accounts a ON a.id = l.staff_id "+
			"WHERE l.kind = 'customer' AND l.pseudonym_id = $1 ORDER BY l.id DESC LIMIT 10", pseudonymID) {
			out.Views = append(out.Views, customerSeenOut{At: isoTime(r.t("at")), Staff: r.s("staff"), Reason: r.s("reason")})
		}
		return out
	})
}

// listCustomerViewLog は全員分の操作履歴（新しい順）。before があれば、その ID より前だけ。
func listCustomerViewLog(before *int64) customerViewLogOut {
	rows := inTx(func(t *tx) []row {
		return t.all("SELECT l.id, l.at, a.name AS staff, l.kind, l.segment, l.pseudonym_id, l.reason FROM customer_view_log l JOIN staff_accounts a ON a.id = l.staff_id "+
			"WHERE ($1::bigint IS NULL OR l.id < $1::bigint) ORDER BY l.id DESC LIMIT $2", before, customerViewLogPage+1)
	})
	out := customerViewLogOut{Items: []customerViewLogRowOut{}}
	if len(rows) > customerViewLogPage { // 次がある
		rows = rows[:customerViewLogPage]
		out.NextBefore = ptr(rows[customerViewLogPage-1].i("id"))
	}
	for _, r := range rows {
		out.Items = append(out.Items, customerViewLogRowOut{ID: r.i("id"), At: isoTime(r.t("at")), Staff: r.s("staff"), Kind: r.s("kind"),
			Segment: r.s("segment"), Label: segmentLabels[r.s("segment")], CustomerID: r.sN("pseudonym_id"), Reason: r.s("reason")})
	}
	return out
}
