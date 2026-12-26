package main

// 宅配の分析（集計と API）と、宅配つきのダミーの履歴。

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

// login はスタッフ・店長・配達員のヘッダー。
func (s *testShop) login(account string) map[string]string {
	s.t.Helper()
	out := s.must("POST", "/api/staff/login", nil, map[string]any{"email": account + "@oasis-cafe.example", "password": goldenStaffPass}, 200)
	return map[string]string{"Authorization": "Bearer " + out["token"].(string)}
}

// 本物の操作（注文 → 配車 → 到着・不在・再配達・取消し）を、時計を決めて流し、手で数えた値と比べる。
func TestDeliveryAnalyticsMatchTheNumbersCountedByHand(t *testing.T) {
	s := newShop(t)
	const store = "terminal-central" // 届ける先は、発着場（送料 200）と岩山（300）
	latte := s.variant("cafe-latte", "M", "hot")
	clock := func(at string) time.Time { // 店のローカル時刻（UTC+9）
		ts, err := time.Parse("2006-01-02 15:04 -0700", at+" +0900")
		if err != nil {
			t.Fatal(err)
		}
		freezeClock(&ts)
		return ts
	}
	const tue, wed = "2026-12-01 ", "2026-12-02 "
	clock(tue + "08:59")
	staff := s.login("staff-" + store)
	clock(tue + "12:59")
	courier := s.login("courier-" + store + "-1")
	courierID := inTx(func(tx *tx) int {
		return tx.one("SELECT id FROM staff_accounts WHERE email = $1", "courier-"+store+"-1@oasis-cafe.example").i("id")
	})
	onOrder := func(id, action string, body any) {
		t.Helper()
		s.must("POST", "/api/staff/orders/"+id+"/"+action, staff, body, 200)
	}
	prepare := func(id string) {
		t.Helper()
		for _, a := range []string{"accept", "start", "ready"} {
			onOrder(id, "transition", map[string]any{"action": a})
		}
	}
	// place は、その時刻に、選べるいちばん早い枠で宅配を頼んで、支払う
	place := func(at, slotDay string, area int) string {
		t.Helper()
		clock(at)
		h := s.user()
		addr := s.must("POST", "/api/addresses", h, map[string]any{"label": "自宅", "area_code": area, "line": "秘密の番地 9-9-9"}, 201)
		var slotID any
		for _, x := range s.must("GET", fmt.Sprintf("/api/stores/%d/slots?date=%s", s.storeID(store), strings.TrimSpace(slotDay)), h, nil, 200)["slots"].([]any) {
			if sl := x.(map[string]any); sl["available"] == true {
				slotID = sl["id"]
				break
			}
		}
		s.must("PUT", "/api/cart", h, map[string]any{"store_id": s.storeID(store), "fulfillment": "delivery", "address_id": addr["id"], "slot_id": slotID}, 200)
		s.must("PUT", fmt.Sprintf("/api/cart/items/%d", latte), h, map[string]any{"qty": 2}, 200)
		code, order := s.place(h, s.must("POST", "/api/cart/checkout-proposal", h, nil, 200)["id"].(string))
		if code != 201 {
			t.Fatalf("宅配の注文: %d %v", code, order)
		}
		id := order["public_id"].(string)
		s.must("POST", "/api/orders/"+id+"/pay", h, nil, 200)
		return id
	}
	depart := func(id, at string) {
		t.Helper()
		clock(at)
		onOrder(id, "assign", map[string]any{"courier_id": courierID})
		onOrder(id, "mock-advance", nil) // 集荷
		onOrder(id, "mock-advance", nil) // 出発
	}
	arrive := func(id, at string) {
		t.Helper()
		clock(at)
		onOrder(id, "mock-advance", nil)
	}
	giveUp := func(id, at, reason string) {
		t.Helper()
		clock(at)
		s.must("POST", "/api/courier/deliveries/"+id+"/fail", courier, map[string]any{"reason": reason}, 200)
	}

	// 発着場へ 5 件: 受付から到着まで 60・70・80・90・100 分、出発から到着まで 20・25・30・35・40 分
	for _, c := range [][3]string{{"09:00", "09:40", "10:00"}, {"09:05", "09:50", "10:15"}, {"09:10", "10:00", "10:30"}, {"09:15", "10:10", "10:45"}, {"09:20", "10:20", "11:00"}} {
		id := place(tue+c[0], tue, 2)
		prepare(id)
		depart(id, tue+c[1])
		arrive(id, tue+c[2])
	}
	// 岩山へ: 1 回目は不在、当日の再配達で届く（受付から 200 分、2 回目の出発から 50 分）
	again := place(tue+"09:30", tue, 3)
	prepare(again)
	depart(again, tue+"10:10")
	giveUp(again, tue+"10:40", "absent")
	onOrder(again, "redeliver", nil)
	depart(again, tue+"12:00")
	arrive(again, tue+"12:50")
	// 岩山へ: 翌日の枠（出発から 30 分。受付から到着までには、数えない）
	next := place(tue+"09:40", wed, 3)
	prepare(next)
	clock(wed + "09:55")
	staff = s.login("staff-" + store)
	depart(next, wed+"10:00")
	arrive(next, wed+"10:30")
	// 岩山へ: 不在と、そのほかの理由で届けられず、取り消した 2 件
	for _, reason := range []string{"absent", "other"} {
		id := place(tue+"10:00", tue, 3)
		prepare(id)
		depart(id, tue+"10:50")
		giveUp(id, tue+"11:20", reason)
		onOrder(id, "transition", map[string]any{"action": "cancel", "reason": "お届けできないため"})
	}
	// 店頭受け取りの 3 件
	for i := 0; i < 3; i++ {
		clock(tue + "11:30")
		id := s.paidOrder(s.user(), store, [][2]int{{latte, 1}})["public_id"].(string)
		prepare(id)
		onOrder(id, "transition", map[string]any{"action": "complete"})
	}

	now := clock("2026-12-07 12:00") // 月曜。直前の週は 11/30〜12/6
	app := dbPool
	asOwner(t)
	withTx(func(tx *tx) {
		analyticsBuild(tx, dateOf(localNow()), analyticsPseudonymKey(true), 9, now, nil, nil, false)
	})
	dbPool = app // 読み取りは、アプリのロールで（0013 の GRANT も確かめる）

	manager := s.login("manager")
	path := func(code string) string {
		return fmt.Sprintf("/api/analytics/delivery?grain=week&count=1&store_id=%d", s.storeID(code))
	}
	code, raw, _ := s.do("GET", path(store), manager, nil)
	if code != 200 {
		t.Fatalf("%d %s", code, raw)
	}
	if strings.Contains(string(raw), "番地") {
		t.Error("住所が応答に出ている")
	}
	var got map[string]json.RawMessage
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"total": `{"orders":10,"pickup_orders":3,"delivery_orders":7,"delivery_share_pct":70.0,"delivery_sales_lumi":8600,"delivery_fee_lumi":1600,` +
			`"attempts":10,"absent":2,"failed_other":1,"absence_rate_pct":20.0,` +
			`"order_to_door":{"count":6,"p50_minutes":85.0,"p90_minutes":150.0},"ride":{"count":7,"p50_minutes":30.0,"p90_minutes":44.0}}`,
		"points": `[{"start":"2026-11-30","state":"open","pickup_orders":3,"delivery_orders":7,` +
			`"order_to_door":{"count":6,"p50_minutes":85.0,"p90_minutes":150.0},"ride":{"count":7,"p50_minutes":30.0,"p90_minutes":44.0}}]`,
	}
	for k, w := range want {
		if string(got[k]) != w {
			t.Errorf("%s:\n  API    %s\n  手計算 %s", k, got[k], w)
		}
	}
	var out analyticsDeliveryOut
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	if !out.Delivers || out.From != "2026-11-30" || out.To != "2026-12-06" || len(out.Zones) != 2 {
		t.Fatalf("範囲か区画が違う: %s", raw)
	}
	near, far := out.Zones[0], out.Zones[1]
	if near.Name != "発着場" || near.DeliveryOrders != 5 || near.Attempts != 5 || near.Absent != 0 || *near.AbsenceRatePct != 0 || *near.OrderToDoor.P50Minutes != 80 ||
		*near.OrderToDoor.P90Minutes != 96 || *near.Ride.P50Minutes != 30 || *near.Ride.P90Minutes != 38 {
		t.Errorf("発着場: %s", raw)
	}
	if far.Name != "岩山" || far.DeliveryOrders != 2 || far.Attempts != 5 || far.Absent != 2 || far.FailedOther != 1 || *far.AbsenceRatePct != 40 ||
		far.Ride.Count != 2 || far.Ride.P50Minutes != nil || far.OrderToDoor.Count != 1 || far.OrderToDoor.P90Minutes != nil { // 5 件未満は、所要時間を出さない
		t.Errorf("岩山: %s", raw)
	}
	booked := 0
	for _, sl := range out.Slots {
		booked += sl.Booked
	}
	if booked != 7 { // 再配達で戻した枠と、取り消した注文の枠は、数えない
		t.Errorf("予約の合計 %d（7 のはず）: %s", booked, raw)
	}

	// 権限: 店のスタッフは自店だけ（他店は 404）、配達員は 403、顧客は 401。宅配をしない店は delivers = false
	staff = s.login("staff-" + store)
	if _, own, _ := s.do("GET", "/api/analytics/delivery?grain=week&count=1", staff, nil); string(own) != string(raw) {
		t.Errorf("自店の値が、店長が見る値と違う: %s", own)
	}
	for _, c := range []struct {
		who  string
		h    map[string]string
		path string
		want int
	}{{"他店のスタッフ", staff, path("rock-plaza"), 404}, {"配達員", s.login("courier-" + store + "-1"), path(store), 403}, {"顧客", s.user(), path(store), 401}} {
		if code, _, _ := s.do("GET", c.path, c.h, nil); code != c.want {
			t.Errorf("%s: %d（%d のはず）", c.who, code, c.want)
		}
	}
	var none analyticsDeliveryOut
	if s.getJSON(path("rock-school"), manager, &none); none.Delivers || len(none.Zones) != 0 || none.Total.DeliveryOrders != 0 || none.Total.AbsenceRatePct != nil || len(none.DeliveringStores) == 0 {
		t.Errorf("宅配をしない店: %+v", none)
	}
}

// 宅配つきのダミーの履歴は、本物の操作でできる形だけでできている。
func TestDeliveryHistoryLooksLikeRealOrders(t *testing.T) {
	newTestDB(t)
	asOwner(t)
	freezeClock(&goldenNow)
	if n := inTx(func(tx *tx) int { return tx.one("SELECT count(*) AS n FROM deliveries").i("n") }); n != 0 {
		t.Fatalf("--history だけなら、宅配は入らない: %d 件", n)
	}
	if _, err := seedDemo(seedOptions{reset: true, delivery: true}); err == nil {
		t.Error("--delivery は --history と一緒でないと拒否")
	}
	if _, err := seedDemo(seedOptions{reset: true, history: true, delivery: true}); err != nil {
		t.Fatal(err)
	}
	withTx(func(tx *tx) {
		if bad := reconcileStock(tx); len(bad) != 0 {
			t.Errorf("台帳と残高の食い違い: %d 件", len(bad))
		}
		empty := func(what, sql string, args ...any) {
			t.Helper()
			if rows := tx.all(sql, args...); len(rows) != 0 {
				t.Errorf("%s: %d 件（例 %v）", what, len(rows), rows[0])
			}
		}
		empty("枠の予約と、届いた配達の数が違う", "SELECT s.id FROM delivery_slots s LEFT JOIN deliveries d ON d.slot_id = s.id AND d.status = 'delivered' "+
			"GROUP BY s.id HAVING s.booked <> count(d.id)")
		empty("届けない区画・最低注文額に足りない・送料が違う", "SELECT o.id FROM orders o JOIN deliveries d ON d.order_id = o.id JOIN delivery_zones z ON z.id = d.zone_id "+
			"WHERE o.subtotal_lumi < z.min_order_lumi OR o.delivery_fee_lumi <> CASE WHEN o.subtotal_lumi >= z.free_over_lumi THEN 0 ELSE z.fee_lumi END "+
			"OR NOT EXISTS (SELECT 1 FROM store_zones sz WHERE sz.store_id = o.store_id AND sz.zone_id = d.zone_id)")
		empty("宅配の注文と配達の行が合わない", "SELECT o.id FROM orders o LEFT JOIN deliveries d ON d.order_id = o.id WHERE (o.fulfillment = 'delivery') <> (d.id IS NOT NULL)")
		empty("支払いの額・状態", "SELECT o.id FROM orders o JOIN payments p ON p.order_id = o.id WHERE p.amount_lumi <> o.total_lumi OR (o.status = 'completed') <> (p.status = 'paid')")
		empty("締めを過ぎた枠", "SELECT d.id FROM deliveries d JOIN delivery_slots s ON s.id = d.slot_id WHERE s.starts_at < d.created_at + make_interval(mins => $1::int)", prepMinutes+leadMinutes)

		// 状態の履歴は、遷移の表が許すものだけで、時刻が戻らず、最後が今の状態
		last := map[int]row{}
		redelivered, sameDay := 0, 0
		for _, e := range tx.all("SELECT e.order_id, e.from_status, e.to_status, e.actor_type, e.at, o.status, o.placed_at FROM order_events e JOIN orders o ON o.id = e.order_id " +
			"WHERE o.fulfillment = 'delivery' ORDER BY e.order_id, e.id") {
			prev := last[e.i("order_id")]
			if prev == nil {
				if e.s("to_status") != "placed" {
					t.Fatalf("最初の状態: %v", e)
				}
			} else {
				if e.s("from_status") != prev.s("to_status") || e.t("at").Before(prev.t("at")) {
					t.Fatalf("履歴がつながらない: %v のあとに %v", prev, e)
				}
				checkTransition(e.s("from_status"), e.s("to_status"), e.s("actor_type"), "invalid_transition")
			}
			if e.s("to_status") == "delivered" {
				if e.t("at").After(goldenNow) {
					t.Errorf("まだ届いていないはずの配達: %v", e)
				}
				if e.t("at").Sub(e.t("placed_at")) < 12*time.Hour {
					sameDay++
				}
			}
			if e.s("from_status") == "delivery_failed" && e.s("to_status") == "ready" {
				redelivered++
			}
			last[e.i("order_id")] = e
		}
		for id, e := range last {
			if e.s("to_status") != e.s("status") {
				t.Errorf("注文 %d: 履歴の最後 %s と今の状態 %s", id, e.s("to_status"), e.s("status"))
			}
		}
		if len(last) < 100 || redelivered == 0 || sameDay == 0 {
			t.Errorf("宅配が少なすぎる: %d 件（再配達 %d・当日 %d）", len(last), redelivered, sameDay)
		}
		// 集計は、元の注文の合計と同じ（確定した日だけ）
		today := dateOf(localNow()).String()
		sum := tx.one("SELECT sum(orders)::int AS n, sum(sales_lumi)::int AS sales, sum(fee_lumi)::int AS fee, sum(cardinality(ride_seconds))::int AS rides FROM analytics.daily_delivery_stats")
		src := tx.one("SELECT count(*)::int AS n, sum(total_lumi)::int AS sales, sum(delivery_fee_lumi)::int AS fee FROM orders WHERE fulfillment = 'delivery' AND status = 'completed' AND business_date < $1", today)
		if sum.i("n") != src.i("n") || sum.i("sales") != src.i("sales") || sum.i("fee") != src.i("fee") || sum.i("rides") != src.i("n") {
			t.Errorf("集計 %v が、注文 %v と違う", sum, src)
		}
	})
}
