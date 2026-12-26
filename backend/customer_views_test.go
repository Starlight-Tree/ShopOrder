package main

// 個別の顧客: 見られる人・操作履歴・隠した区分・期限と、応答に個人が分かるものが出ないこと。

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

const customerViews = "/api/analytics/customer-views"

// addManager は店長を足して、ログインする（store が空なら全店）。
func (s *testShop) addManager(account, store string) map[string]string {
	s.t.Helper()
	var storeID *int
	if store != "" {
		storeID = ptr(s.storeID(store))
	}
	withTx(func(tx *tx) {
		tx.exec("INSERT INTO staff_accounts (store_id, role, name, email, password_hash) VALUES ($1, 'manager', $2, $3, $4)",
			storeID, account, account+"@oasis-cafe.example", hashPassword(goldenStaffPass))
	})
	return s.login(account)
}

func viewLogRows() int {
	return inTx(func(tx *tx) int { return tx.one("SELECT count(*) AS n FROM customer_view_log").i("n") })
}

func (s *testShop) openView(h map[string]string, segment string) customerViewOut {
	s.t.Helper()
	code, b, _ := s.do("POST", customerViews, h, map[string]any{"segment": segment, "reason": "suggestion"})
	var out customerViewOut
	if err := json.Unmarshal(b, &out); code != 201 || err != nil {
		s.t.Fatalf("一覧を開けない: %d %s", code, b)
	}
	return out
}

func TestOnlyTheManagerOfAllStoresCanSeeCustomers(t *testing.T) {
	s := newShop(t)
	freezeClock(&goldenNow)
	manager := s.login("manager")
	view := s.openView(manager, "at_risk")
	before := viewLogRows()
	body := map[string]any{"segment": "at_risk", "reason": "suggestion"}
	for who, tc := range map[string]struct {
		h      map[string]string
		status int
	}{
		"店つきの店長": {s.addManager("store-manager", "residential-main"), 403}, "スタッフ": {s.login("staff-residential-main"), 403},
		"配達員": {s.login("courier-residential-main-1"), 403}, "顧客": {s.user(), 401}, "ログインなし": {nil, 401},
	} {
		for _, req := range []struct {
			method, path string
			body         any
		}{{"POST", customerViews, body}, {"GET", customerViews + "/" + view.ID, nil}, {"GET", customerViews + "/" + view.ID + "/customers/" + view.Items[0].ID, nil}, {"GET", "/api/analytics/customer-view-log", nil}} {
			if code, b, _ := s.do(req.method, req.path, tc.h, req.body); code != tc.status {
				t.Errorf("%s: %s %s: %d %.200s", who, req.method, req.path, code, b)
			}
		}
	}
	// ほかの全店の店長が開いた一覧は、無いのと同じ
	other := s.addManager("second-manager", "")
	for _, path := range []string{"", "/customers/" + view.Items[0].ID} {
		if code, b, _ := s.do("GET", customerViews+"/"+view.ID+path, other, nil); code != 404 {
			t.Errorf("他の店長の一覧: %d %.200s", code, b)
		}
	}
	if n := viewLogRows(); n != before {
		t.Errorf("断ったのに、操作履歴が %d 行増えた", n-before)
	}
}

func TestOpeningCustomersIsLoggedAndMatchesTheOrders(t *testing.T) {
	s := newShop(t)
	now := goldenNow
	freezeClock(&now)
	manager := s.login("manager")
	view := s.openView(manager, "at_risk")
	if viewLogRows() != 1 {
		t.Fatal("一覧を開いたら、1 行")
	}
	shown := s.must("GET", "/api/analytics/customers", manager, nil, 200)
	if float64(view.Customers) != shown["at_risk_customers"] || view.Customers != 23 || view.Label != "離れかけ" || view.Reason != "suggestion" || view.Offset != 0 || view.Limit != 10 || len(view.Items) != 10 {
		t.Fatalf("一覧: %+v", view)
	}
	// 次の 10 人・読み直しでは増えない。全部をつなぐと、区分の全員が、決めた順に 1 回ずつ出る
	var all []customerRowOut
	for offset := 0; offset <= 30; offset += 10 {
		var page customerViewOut
		if code := s.getJSON(fmt.Sprintf("%s/%s?offset=%d", customerViews, view.ID, offset), manager, &page); code != 200 || page.ID != view.ID || page.Offset != offset || page.Items == nil {
			t.Fatalf("offset=%d: %d %+v", offset, code, page)
		}
		if offset == 0 && !reflect.DeepEqual(page, view) {
			t.Errorf("読み直しが、開いたときと違う")
		}
		all = append(all, page.Items...)
	}
	if viewLogRows() != 1 {
		t.Error("読み直しで、操作履歴が増えた")
	}
	seen := map[string]bool{}
	for i, c := range all {
		seen[c.ID] = true
		if i > 0 {
			p := all[i-1]
			if p.LastOrderDate < c.LastOrderDate || (p.LastOrderDate == c.LastOrderDate && (p.SpendLumi < c.SpendLumi || (p.SpendLumi == c.SpendLumi && p.ID >= c.ID))) {
				t.Errorf("並びが違う: %+v のあとに %+v", p, c)
			}
		}
	}
	if len(all) != 23 || len(seen) != 23 {
		t.Errorf("全部で %d 人（重なりを除くと %d 人）", len(all), len(seen))
	}

	// 1 人を開くたびに 1 行
	id := all[0].ID
	open := func() (string, customerDetailOut) {
		t.Helper()
		code, b, _ := s.do("GET", customerViews+"/"+view.ID+"/customers/"+id, manager, nil)
		var out customerDetailOut
		if err := json.Unmarshal(b, &out); code != 200 || err != nil {
			t.Fatalf("1 人: %d %s", code, b)
		}
		return string(b), out
	}
	open()
	now = now.Add(time.Minute)
	freezeClock(&now)
	raw, got := open()
	if viewLogRows() != 3 {
		t.Errorf("1 人を 2 回開いたら、2 行増える: %d 行", viewLogRows())
	}
	if want := []customerSeenOut{{isoTime(now), "店長（全店）", "suggestion"}, {isoTime(goldenNow), "店長（全店）", "suggestion"}}; !reflect.DeepEqual(got.Views, want) {
		t.Errorf("この顧客を見た履歴: %+v", got.Views)
	}

	// 元の注文から、別に数えた値と同じ
	app := dbPool
	asOwner(t)
	var user row
	want := customerDetailOut{ID: id, ViewID: view.ID, Segment: "at_risk", Label: "離れかけ", Reason: "suggestion", AsOf: "2026-11-26", History: []customerOrderOut{}, Views: got.Views}
	qty, stores, secrets := map[string]int{}, map[string]int{}, []string{}
	withTx(func(tx *tx) {
		user = tx.one("SELECT u.id, u.display_name, u.auth_user_id FROM users u JOIN analytics.customer_pseudonyms p ON p.user_id = u.id WHERE p.pseudonym_id = $1", id)
		for _, o := range tx.all("SELECT o.id, o.public_id, o.business_date, s.name, o.fulfillment, o.total_lumi FROM orders o JOIN stores s ON s.id = o.store_id "+
			"WHERE o.user_id = $1 AND o.status = 'completed' AND o.business_date BETWEEN '2026-08-28' AND '2026-11-25' ORDER BY o.business_date DESC, o.placed_at DESC, o.id DESC", user.i("id")) {
			h := customerOrderOut{Date: o.date("business_date").String(), Store: o.s("name"), Fulfillment: o.s("fulfillment"), TotalLumi: o.i("total_lumi")}
			for _, it := range tx.all("SELECT name, size, temperature, qty FROM order_items WHERE order_id = $1 ORDER BY id", o.i("id")) {
				h.Items = append(h.Items, customerItemOut{it.s("name"), it.s("size"), it.s("temperature"), it.i("qty")})
				qty[it.s("name")] += it.i("qty")
			}
			want.History = append(want.History, h)
			want.SpendLumi += h.TotalLumi
			stores[h.Store]++
			secrets = append(secrets, o.s("public_id"))
		}
	})
	dbPool = app
	want.Orders, want.LastOrderDate = len(want.History), want.History[0].Date
	last, _ := parseDate(want.LastOrderDate)
	want.RecencyDays = (dateOnly{2026, 11, 26}).daysSince(last)
	if got.FavoriteItem == nil || got.FavoriteItem.Qty != qty[got.FavoriteItem.Name] {
		t.Fatalf("いちばん頼む品: %+v（%v）", got.FavoriteItem, qty)
	}
	for name, n := range qty {
		if n > got.FavoriteItem.Qty {
			t.Errorf("いちばん頼む品は %s（%d）のはず: %+v", name, n, got.FavoriteItem)
		}
	}
	for name, n := range stores {
		if all[0].FavoriteStore == nil || n > stores[*all[0].FavoriteStore] {
			t.Errorf("よく使う店は %s のはず", name)
		}
	}
	want.FavoriteItem = got.FavoriteItem
	if !reflect.DeepEqual(got, want) {
		t.Errorf("1 人の注文が、元の注文と違う:\n  応答 %+v\n  元   %+v", got, want)
	}
	if row := all[0]; row.Orders != want.Orders || row.SpendLumi != want.SpendLumi || row.LastOrderDate != want.LastOrderDate {
		t.Errorf("一覧の値: %+v", row)
	}

	// だれか分かるものは、応答のどこにも出ない（項目の名前も、約束のものだけ）
	list, _ := json.Marshal(all)
	_, log, _ := s.do("GET", "/api/analytics/customer-view-log", manager, nil)
	for _, secret := range append(secrets, user.s("display_name"), user.s("auth_user_id"), "dev:", "@", "user_id", "public_id", "placed_at", "address") {
		for where, text := range map[string]string{"一覧": string(list), "1 人": raw, "操作履歴": string(log)} {
			if strings.Contains(text, secret) {
				t.Errorf("%sに %q が出ている", where, secret)
			}
		}
	}
	var keys map[string]any
	_ = json.Unmarshal([]byte(raw), &keys)
	if len(keys) != 13 {
		t.Errorf("1 人の応答の項目が増えた: %v", keys)
	}
}

func TestUnknownCustomersAreNotFoundAndNotLogged(t *testing.T) {
	s := newShop(t)
	freezeClock(&goldenNow)
	manager := s.login("manager")
	view, regular := s.openView(manager, "at_risk"), s.openView(manager, "regular")
	before := viewLogRows()
	for name, tc := range map[string]struct {
		path   string
		status int
	}{
		"ほかの区分の ID": {view.ID + "/customers/" + regular.Items[0].ID, 404}, "知らない ID": {view.ID + "/customers/" + strings.Repeat("0", 32), 404},
		"仮名 ID の形でない": {view.ID + "/customers/1", 404}, "長すぎる ID": {view.ID + "/customers/" + strings.Repeat("0", 33), 422},
		"知らない一覧": {newUUIDv4() + "/customers/" + view.Items[0].ID, 404}, "一覧の ID が UUID でない": {"x/customers/" + view.Items[0].ID, 422},
		"無い一覧の読み直し": {newUUIDv4(), 404}, "負の offset": {view.ID + "?offset=-1", 422},
	} {
		if code, b, _ := s.do("GET", customerViews+"/"+tc.path, manager, nil); code != tc.status {
			t.Errorf("%s: %d %.200s", name, code, b)
		}
	}
	for _, body := range []map[string]any{{"segment": "at_risk"}, {"reason": "suggestion"}, {"segment": "vip", "reason": "suggestion"}, {"segment": "at_risk", "reason": "curious"}, {"segment": "at_risk", "reason": ""}} {
		if code, b, _ := s.do("POST", customerViews, manager, body); code != 422 {
			t.Errorf("%v: %d %.200s", body, code, b)
		}
	}
	if n := viewLogRows(); n != before {
		t.Errorf("操作履歴が %d 行増えた", n-before)
	}
}

func TestViewsExpireAfter60Minutes(t *testing.T) {
	s := newShop(t)
	now := goldenNow
	freezeClock(&now)
	manager := s.login("manager")
	view := s.openView(manager, "at_risk")
	list, one := customerViews+"/"+view.ID, customerViews+"/"+view.ID+"/customers/"+view.Items[0].ID
	now = goldenNow.Add(time.Hour - time.Second)
	freezeClock(&now)
	s.must("GET", list, manager, nil, 200)
	s.must("GET", one, manager, nil, 200) // 1 人を開いても、期限は延びない
	now = goldenNow.Add(time.Hour)
	freezeClock(&now)
	before := viewLogRows()
	for _, path := range []string{list, one} {
		if code, b, _ := s.do("GET", path, manager, nil); code != 409 || !strings.Contains(string(b), `"code":"view_expired"`) {
			t.Errorf("60 分のあと: %d %s", code, b)
		}
	}
	if viewLogRows() != before {
		t.Error("期限を過ぎた一覧で、操作履歴が増えた")
	}
}

func TestHiddenSegmentsCannotBeOpened(t *testing.T) {
	s := newShop(t)
	freezeClock(&goldenNow)
	manager := s.login("manager")
	view, atRisk := s.openView(manager, "dormant"), s.openView(manager, "at_risk")
	app := dbPool
	asOwner(t)
	withTx(func(tx *tx) { // 休眠を 3 人に、常連を 0 人にする
		tx.exec("DELETE FROM analytics.customer_rfm WHERE segment = 'loyal'")
		tx.exec("DELETE FROM analytics.customer_rfm WHERE segment = 'dormant' AND pseudonym_id NOT IN (SELECT pseudonym_id FROM analytics.customer_rfm WHERE segment = 'dormant' ORDER BY 1 LIMIT 3)")
	})
	dbPool = app
	before := viewLogRows()
	hidden := map[string]bool{}
	for _, x := range s.must("GET", "/api/analytics/customers", manager, nil, 200)["segments"].([]any) {
		seg := x.(map[string]any)
		name := seg["segment"].(string)
		code, b, _ := s.do("POST", customerViews, manager, map[string]any{"segment": name, "reason": "inquiry"})
		if seg["suppressed"] == true || seg["customers"] == 0.0 {
			hidden[name] = true
			if code != 409 || !strings.Contains(string(b), `"code":"segment_hidden"`) {
				t.Errorf("%s: %d %s", name, code, b)
			}
		} else if before++; code != 201 {
			t.Errorf("%s: %d %s", name, code, b)
		}
	}
	// 休眠（3 人）だけを隠すと引き算で戻せるので、もう 1 つ（いちばん少ない離れかけ）も隠れている
	if !reflect.DeepEqual(hidden, map[string]bool{"loyal": true, "dormant": true, "at_risk": true}) {
		t.Fatalf("前提: 開けない区分 %v", hidden)
	}
	for _, v := range []customerViewOut{view, atRisk} { // 開いたあとに隠れた区分も、もう見られない
		for _, path := range []string{"", "/customers/" + v.Items[0].ID} {
			if code, b, _ := s.do("GET", customerViews+"/"+v.ID+path, manager, nil); code != 409 || !strings.Contains(string(b), `"code":"segment_hidden"`) {
				t.Errorf("隠れたあとの %s%s: %d %s", v.Segment, path, code, b)
			}
		}
	}
	if n := viewLogRows(); n != before {
		t.Errorf("開けなかったのに、操作履歴が増えた: %d 行（%d 行のはず）", n, before)
	}
}

func TestCustomerViewLogIsPagedAndAppendOnly(t *testing.T) {
	s := newShop(t)
	freezeClock(&goldenNow)
	manager, other := s.login("manager"), s.addManager("second-manager", "")
	view := s.openView(manager, "at_risk")
	for i := 0; i < 50; i++ {
		s.must("GET", customerViews+"/"+view.ID+"/customers/"+view.Items[i%3].ID, manager, nil, 200)
	}
	s.openView(other, "regular")
	page := func(query string) customerViewLogOut {
		t.Helper()
		var out customerViewLogOut
		if code := s.getJSON("/api/analytics/customer-view-log"+query, manager, &out); code != 200 {
			t.Fatalf("操作履歴: %d", code)
		}
		return out
	}
	first := page("")
	if len(first.Items) != 50 || first.NextBefore == nil || *first.NextBefore != first.Items[49].ID {
		t.Fatalf("1 ページ目: %d 件・%v", len(first.Items), first.NextBefore)
	}
	if top := first.Items[0]; top.Staff != "second-manager" || top.Kind != "list" || top.Segment != "regular" || top.Label != "通い" || top.CustomerID != nil || top.Reason != "suggestion" || top.At != isoTime(goldenNow) {
		t.Errorf("新しい順・全員分: %+v", top)
	}
	if one := first.Items[1]; one.Kind != "customer" || one.CustomerID == nil || *one.CustomerID != view.Items[49%3].ID || one.Staff != "店長（全店）" {
		t.Errorf("1 人を開いた記録: %+v", one)
	}
	rest := page(fmt.Sprintf("?before=%d", *first.NextBefore))
	if len(rest.Items) != 2 || rest.NextBefore != nil || rest.Items[1].Kind != "list" || rest.Items[0].ID >= first.Items[49].ID {
		t.Errorf("2 ページ目: %+v", rest)
	}
	detail := s.must("GET", customerViews+"/"+view.ID+"/customers/"+view.Items[0].ID, manager, nil, 200)
	if n := len(detail["views"].([]any)); n != 10 {
		t.Errorf("この顧客を見た履歴は、新しい 10 件: %d 件", n)
	}

	// アプリのロールの権限は role_test.go。所有者でも、トリガーが書き換えと削除を止める
	asOwner(t)
	for _, q := range []string{"UPDATE customer_view_log SET reason = 'inquiry'", "DELETE FROM customer_view_log"} {
		if got := sqlState(q); got != "23000" {
			t.Errorf("%s: SQLSTATE %q", q, got)
		}
	}
	if _, err := seedDemo(seedOptions{reset: true}); err != nil { // 入れ直しのときだけ、消える
		t.Fatal(err)
	}
	if n := viewLogRows(); n != 0 {
		t.Errorf("--reset のあとに %d 行残った", n)
	}
}

func TestFavoritesBreakTiesByTheLatestUse(t *testing.T) {
	s := newShop(t)
	freezeClock(&goldenNow)
	manager := s.login("manager")
	view := s.openView(manager, "at_risk")
	id := view.Items[0].ID
	app := dbPool
	asOwner(t)
	withTx(func(tx *tx) { // 2 つの店に 2 回ずつ。同じ日の、あとに使った方（店 2・紅茶）を選ぶ
		tx.exec("DELETE FROM analytics.customer_orders WHERE pseudonym_id = $1", id)
		for i, o := range []struct {
			day     string
			storeID int
			item    string
		}{{"2026-11-01", 2, "紅茶"}, {"2026-11-05", 1, "ラテ"}, {"2026-11-05", 1, "ラテ"}, {"2026-11-05", 2, "紅茶"}} {
			tx.exec("INSERT INTO analytics.customer_orders (pseudonym_id, business_date, seq, store_id, store_name, fulfillment, total_lumi, items, built_at) "+
				"VALUES ($1, $2, $3, $4, $5, 'pickup', 100, jsonb_build_array(jsonb_build_object('name', $6::text, 'size', 'M', 'temperature', 'hot', 'qty', 1)), $7)",
				id, o.day, i+1, o.storeID, "店 "+strconv.Itoa(o.storeID), o.item, goldenNow)
		}
	})
	dbPool = app
	var page customerViewOut
	s.getJSON(customerViews+"/"+view.ID, manager, &page)
	var one customerDetailOut
	s.getJSON(customerViews+"/"+view.ID+"/customers/"+id, manager, &one)
	if *page.Items[0].FavoriteStore != "店 2" || *one.FavoriteItem != (favoriteItemOut{"紅茶", 2}) {
		t.Errorf("同じ数なら、新しく使った方: %s・%+v", *page.Items[0].FavoriteStore, *one.FavoriteItem)
	}
}

// customer_orders は、RFM と同じ注文だけでできていて、何度作っても同じ。鍵を変えたら、古い仮名 ID の行は残らない。
func TestCustomerOrdersAreRebuiltFromTheSameOrdersAsRFM(t *testing.T) {
	newTestDB(t)
	asOwner(t)
	freezeClock(&goldenNow)
	today := dateOf(goldenNow.Add(9 * time.Hour))
	build := func(key []byte, rekey bool) {
		withTx(func(tx *tx) { analyticsBuild(tx, today, key, 9, goldenNow, nil, nil, rekey) })
	}
	snapshot := func() string {
		return inTx(func(tx *tx) string {
			return tx.one("SELECT md5(string_agg(c::text, '|' ORDER BY pseudonym_id, business_date, seq)) || ' ' || count(*) AS s FROM analytics.customer_orders c").s("s")
		})
	}
	differs := func() int { // RFM と、回数・金額・最後の日・期間が合わない人
		return inTx(func(tx *tx) int {
			return tx.one("SELECT count(*) AS n FROM analytics.customer_rfm r FULL JOIN (SELECT pseudonym_id, count(*) AS orders, sum(total_lumi) AS spend, max(business_date) AS last_date, "+
				"min(business_date) AS first_date FROM analytics.customer_orders GROUP BY 1) c USING (pseudonym_id) "+
				"WHERE (r.orders, r.spend_lumi, r.last_order_date, r.first_order_date) IS DISTINCT FROM (c.orders, c.spend, c.last_date, c.first_date) OR c.first_date < $1", today.addDays(-rfmWindowDays).String()).i("n")
		})
	}
	seeded := snapshot()
	if differs() != 0 || strings.HasSuffix(seeded, " 0") {
		t.Fatalf("seed の集計が、RFM と合わない: %s", seeded)
	}
	build(devPseudonymKeyBytes(), false)
	if got := snapshot(); got != seeded {
		t.Errorf("同じ入力で、違う結果: %s → %s", seeded, got)
	}
	build([]byte("another-pseudonym-key-0123456789"), true)
	if got := snapshot(); got == seeded || differs() != 0 {
		t.Errorf("鍵を変えたあと: %s → %s（RFM と合わない人 %d）", seeded, got, differs())
	}
	withTx(func(tx *tx) {
		var columns []string
		for _, r := range tx.all("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'analytics' AND table_name = 'customer_orders' ORDER BY ordinal_position") {
			columns = append(columns, r.s("c"))
		}
		if got := strings.Join(columns, " "); got != "pseudonym_id business_date seq store_id store_name fulfillment total_lumi items built_at" { // 注文番号・時刻・users.id を足さない
			t.Errorf("customer_orders の列: %s", got)
		}
	})
}
