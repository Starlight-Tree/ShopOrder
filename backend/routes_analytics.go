package main

// 分析（P4）の API。店長は全店（?store_id= で 1 店に絞れる）、店舗スタッフは自店の売上・在庫だけ。
// 顧客・配達員は使えない（顧客は 401、配達員は 403）。顧客の分析（RFM・コホート）と、個別の顧客（customer_views.go）は、全店の店長だけ（店舗スタッフと、店に属する店長は 403）。

import (
	"net/http"
	"slices"
)

var (
	countDefault = map[string]int{"day": 28, "week": 12, "month": 3}
	countMax     = map[string]int{"day": 90, "week": 26, "month": 12}
)

// analyticsScope は見られる店を決める。店つきのアカウントは自店だけ（他店は 404）。店の無い店長は、store_id で絞れる（無ければ全店）。
func analyticsScope(t *tx, staff staffUser, storeID *int) *int {
	sid := resolveStore(staff, storeID, false)
	if sid != nil {
		requireStore(t, *sid)
	}
	return sid
}

func analyticsToday() dateOnly { return dateOf(localNow()) }

func (s *server) routesAnalytics() {
	s.route("/api/analytics/overview", on("GET", s.overviewH))
	s.route("/api/analytics/sales", on("GET", s.salesH))
	s.route("/api/analytics/products", on("GET", s.productsH))
	s.route("/api/analytics/hourly", on("GET", s.hourlyH))
	s.route("/api/analytics/stock", on("GET", s.analyticsStockH))
	s.route("/api/analytics/delivery", on("GET", s.analyticsDeliveryH))
	s.route("/api/analytics/customers", on("GET", s.customersH))
	s.route("/api/analytics/customer-views", on("POST", s.openCustomerViewH))
	s.route("/api/analytics/customer-views/{view_id}", on("GET", s.customerViewH))
	s.route("/api/analytics/customer-views/{view_id}/customers/{customer_id}", on("GET", s.customerDetailH))
	s.route("/api/analytics/customer-view-log", on("GET", s.customerViewLogH))
}

func (s *server) overviewH(w http.ResponseWriter, r *http.Request) {
	staff := orderStaff(r)
	var v validation
	storeID := v.queryStoreID(r)
	v.finish(nil)
	out := inTx(func(t *tx) overviewOut {
		sid := analyticsScope(t, staff, storeID)
		o := analyticsOverview(t, sid, analyticsToday())
		o.Scope = scopeInfo(t, sid)
		return o
	})
	writeJSON(w, http.StatusOK, out, nil)
}

// queryGrain は集計の単位（grain。省略なら def）と、点の数（count。省略なら単位ごとの既定、多すぎれば単位ごとの上限）。
func (v *validation) queryGrain(r *http.Request, def string) (string, int) {
	grain := def
	if vals, ok := r.URL.Query()["grain"]; ok {
		if !slices.Contains([]string{"day", "week", "month"}, vals[0]) {
			v.addQuery("literal_error", "grain", "Input should be 'day', 'week' or 'month'", vals[0])
		} else {
			grain = vals[0]
		}
	}
	n := countDefault[grain]
	if p := intPtr(v.queryInt(r, "count", i64(1), i64(90))); p != nil && *p != 0 {
		n = *p
	}
	return grain, min(n, countMax[grain])
}

func (s *server) salesH(w http.ResponseWriter, r *http.Request) {
	staff := orderStaff(r)
	var v validation
	grain, n := v.queryGrain(r, "day")
	storeID := v.queryStoreID(r)
	v.finish(nil)
	out := inTx(func(t *tx) salesSeriesOut {
		sid := analyticsScope(t, staff, storeID)
		o := analyticsSales(t, sid, analyticsToday(), grain, n)
		o.Scope = scopeInfo(t, sid)
		return o
	})
	writeJSON(w, http.StatusOK, out, nil)
}

func (s *server) productsH(w http.ResponseWriter, r *http.Request) {
	staff := orderStaff(r)
	var v validation
	days := 28
	if p := intPtr(v.queryInt(r, "days", i64(7), i64(90))); p != nil {
		days = *p
	}
	storeID := v.queryStoreID(r)
	v.finish(nil)
	out := inTx(func(t *tx) productsOut {
		sid := analyticsScope(t, staff, storeID)
		o := analyticsProducts(t, sid, analyticsToday(), days)
		o.Scope = scopeInfo(t, sid)
		return o
	})
	writeJSON(w, http.StatusOK, out, nil)
}

func (s *server) hourlyH(w http.ResponseWriter, r *http.Request) {
	staff := orderStaff(r)
	var v validation
	days := 28
	if p := intPtr(v.queryInt(r, "days", i64(7), i64(90))); p != nil {
		days = *p
	}
	storeID := v.queryStoreID(r)
	v.finish(nil)
	out := inTx(func(t *tx) hourlyOut {
		sid := analyticsScope(t, staff, storeID)
		o := analyticsHourly(t, sid, analyticsToday(), days)
		o.Scope = scopeInfo(t, sid)
		return o
	})
	writeJSON(w, http.StatusOK, out, nil)
}

func (s *server) analyticsStockH(w http.ResponseWriter, r *http.Request) {
	staff := orderStaff(r)
	var v validation
	storeID := v.queryStoreID(r)
	v.finish(nil)
	out := inTx(func(t *tx) analyticsStockOut {
		sid := analyticsScope(t, staff, storeID)
		o := analyticsStock(t, sid, analyticsToday())
		o.Scope = scopeInfo(t, sid)
		return o
	})
	writeJSON(w, http.StatusOK, out, nil)
}

func (s *server) analyticsDeliveryH(w http.ResponseWriter, r *http.Request) {
	staff := orderStaff(r)
	var v validation
	grain, n := v.queryGrain(r, "week") // 1 日の宅配は数件なので、所要時間は週で見る
	storeID := v.queryStoreID(r)
	v.finish(nil)
	out := inTx(func(t *tx) analyticsDeliveryOut {
		sid := analyticsScope(t, staff, storeID)
		o := analyticsDelivery(t, sid, analyticsToday(), grain, n)
		o.Scope = scopeInfo(t, sid)
		return o
	})
	writeJSON(w, http.StatusOK, out, nil)
}

// allStoresManager は全店の店長。顧客の分析は、全店の店長だけ（顧客全体の集計で、店に分けられない）。
func allStoresManager(r *http.Request) staffUser {
	staff := managerStaff(r)
	if staff.storeID != nil {
		fail(403, "forbidden")
	}
	return staff
}

func (s *server) customersH(w http.ResponseWriter, r *http.Request) {
	allStoresManager(r)
	writeJSON(w, http.StatusOK, inTx(func(t *tx) customersOut { return analyticsCustomers(t, analyticsToday()) }), nil)
}

// ---- 個別の顧客 ----

func (s *server) openCustomerViewH(w http.ResponseWriter, r *http.Request) {
	b := readBody(r)
	staff := allStoresManager(r)
	var v validation
	br := v.object(b)
	segment, reason := "", ""
	if br != nil {
		segment = br.literalField("segment", segments, true, "")
		reason = br.literalField("reason", viewReasons, true, "")
	}
	v.finish(br)
	writeJSON(w, http.StatusCreated, openCustomerView(staff.id, segment, reason), nil)
}

func (s *server) customerViewH(w http.ResponseWriter, r *http.Request) {
	staff := allStoresManager(r)
	var v validation
	viewID, _ := v.pathUUID("view_id", r.PathValue("view_id"))
	offset := 0
	if p := intPtr(v.queryInt(r, "offset", i64(0), nil)); p != nil {
		offset = *p
	}
	v.finish(nil)
	writeJSON(w, http.StatusOK, readCustomerView(staff.id, viewID, offset), nil)
}

func (s *server) customerDetailH(w http.ResponseWriter, r *http.Request) {
	staff := allStoresManager(r)
	var v validation
	viewID, _ := v.pathUUID("view_id", r.PathValue("view_id"))
	id, _ := v.pathString(r, "customer_id", 32)
	v.finish(nil)
	writeJSON(w, http.StatusOK, readCustomer(staff.id, viewID, id), nil)
}

func (s *server) customerViewLogH(w http.ResponseWriter, r *http.Request) {
	allStoresManager(r)
	var v validation
	before := v.queryInt(r, "before", i64(1), nil)
	v.finish(nil)
	writeJSON(w, http.StatusOK, listCustomerViewLog(before), nil)
}
