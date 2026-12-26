package main

// 宅配の分析の読み取り（GET /api/analytics/delivery）。確定した日の日次集計（daily_delivery_stats・daily_delivery_slots）だけを読む。定義は docs/metrics.md「宅配」。

import "sort"

// durationOut は所要時間（分。小数 1 位）。件数が deliveryMinSample に満たないときは、p50・p90 を出さない。
type durationOut struct {
	Count      int      `json:"count"`
	P50Minutes *pyFloat `json:"p50_minutes"`
	P90Minutes *pyFloat `json:"p90_minutes"`
}

type analyticsDeliveryTotalOut struct {
	Orders            int         `json:"orders"`
	PickupOrders      int         `json:"pickup_orders"`
	DeliveryOrders    int         `json:"delivery_orders"`
	DeliverySharePct  *pyFloat    `json:"delivery_share_pct"`
	DeliverySalesLumi int         `json:"delivery_sales_lumi"`
	DeliveryFeeLumi   int         `json:"delivery_fee_lumi"`
	Attempts          int         `json:"attempts"`
	Absent            int         `json:"absent"`
	FailedOther       int         `json:"failed_other"`
	AbsenceRatePct    *pyFloat    `json:"absence_rate_pct"`
	OrderToDoor       durationOut `json:"order_to_door"`
	Ride              durationOut `json:"ride"`
}

type analyticsDeliveryPointOut struct {
	Start          string      `json:"start"`
	State          string      `json:"state"`
	PickupOrders   *int        `json:"pickup_orders"`
	DeliveryOrders *int        `json:"delivery_orders"`
	OrderToDoor    durationOut `json:"order_to_door"`
	Ride           durationOut `json:"ride"`
}

type analyticsDeliveryZoneOut struct {
	ZoneID            int         `json:"zone_id"`
	Name              string      `json:"name"`
	DeliveryOrders    int         `json:"delivery_orders"`
	DeliverySalesLumi int         `json:"delivery_sales_lumi"`
	Attempts          int         `json:"attempts"`
	Absent            int         `json:"absent"`
	FailedOther       int         `json:"failed_other"`
	AbsenceRatePct    *pyFloat    `json:"absence_rate_pct"`
	OrderToDoor       durationOut `json:"order_to_door"`
	Ride              durationOut `json:"ride"`
}

type analyticsDeliverySlotOut struct {
	Hour     int     `json:"hour"`
	Capacity int     `json:"capacity"`
	Booked   int     `json:"booked"`
	FillPct  pyFloat `json:"fill_pct"`
}

type analyticsDeliveryOut struct {
	Scope            scopeOut                    `json:"scope"`
	Grain            string                      `json:"grain"`
	From             string                      `json:"from"`
	To               string                      `json:"to"`
	Delivers         bool                        `json:"delivers"` // この範囲に、宅配をしている店があるか
	DeliveringStores []storeRef                  `json:"delivering_stores"`
	MinSample        int                         `json:"min_sample"`
	Total            analyticsDeliveryTotalOut   `json:"total"`
	Points           []analyticsDeliveryPointOut `json:"points"`
	Zones            []analyticsDeliveryZoneOut  `json:"zones"`
	Slots            []analyticsDeliverySlotOut  `json:"slots"`
}

// deliveryAgg は daily_delivery_stats の行の合計（期間・点・区画ごと）。
type deliveryAgg struct {
	orders, sales, fee, attempts, absent, failedOther int
	door, ride                                        []int // 秒
}

func (a *deliveryAgg) add(r row) {
	a.orders += r.i("orders")
	a.sales += r.i("sales_lumi")
	a.fee += r.i("fee_lumi")
	a.attempts += r.i("attempts")
	a.absent += r.i("absent")
	a.failedOther += r.i("failed_other")
	a.door = append(a.door, r.ints("door_seconds")...)
	a.ride = append(a.ride, r.ints("ride_seconds")...)
}

// percentOf は n ÷ of × 100（小数 1 位）。of が 0 なら nil。
func percentOf(n, of int) *pyFloat {
	if of == 0 {
		return nil
	}
	p := pyFloat(pyRound(float64(n)/float64(of)*100, 1))
	return &p
}

func durationOf(seconds []int) durationOut {
	out := durationOut{Count: len(seconds)}
	if len(seconds) < deliveryMinSample {
		return out
	}
	sort.Ints(seconds)
	at := func(p float64) *pyFloat {
		m := pyFloat(pyRound(percentile(seconds, p)/60, 1))
		return &m
	}
	out.P50Minutes, out.P90Minutes = at(0.5), at(0.9)
	return out
}

func analyticsDelivery(t *tx, storeID *int, today dateOnly, grain string, count int) analyticsDeliveryOut {
	start, end := lastCompleteRange(grain, count, today)
	from, to, scope := start.String(), end.String(), optInt(storeID)
	out := analyticsDeliveryOut{Grain: grain, From: from, To: to, MinSample: deliveryMinSample, DeliveringStores: []storeRef{},
		Points: []analyticsDeliveryPointOut{}, Zones: []analyticsDeliveryZoneOut{}, Slots: []analyticsDeliverySlotOut{}}

	// 区画は、この範囲の店が届ける先を全部出す（0 件でも）。前は届けていて、今はやめた区画も、集計があれば足す
	type zone struct {
		id   int
		name string
	}
	var zones []zone
	byZone := map[int]*deliveryAgg{}
	addZone := func(id int, name string) {
		if byZone[id] == nil {
			byZone[id] = &deliveryAgg{}
			zones = append(zones, zone{id, name})
		}
	}
	for _, r := range t.all("SELECT id, name FROM delivery_zones WHERE id IN (SELECT zone_id FROM store_zones WHERE $1::int IS NULL OR store_id = $1::int) ORDER BY area_code", scope) {
		addZone(r.i("id"), r.s("name"))
	}
	out.Delivers = len(zones) > 0
	// 宅配をしている店の全部（範囲に関係なく）。していない店を選んだときの案内に使う
	for _, r := range t.all("SELECT id, name FROM stores WHERE id IN (SELECT store_id FROM store_zones) ORDER BY id") {
		out.DeliveringStores = append(out.DeliveringStores, storeRef{ID: r.i("id"), Name: r.s("name")})
	}

	// 注文の全体（店頭を含む）と、休業・未集計の区別は、売上の推移と同じ。未集計の店がある日は、どちらの合計にも入れない
	days := periodOf(t, storeID, start, end)
	counted := map[dateOnly]bool{}
	for _, p := range days.points {
		counted[p.date] = p.state == "open"
	}
	total := &deliveryAgg{}
	byStart := map[dateOnly]*deliveryAgg{}
	for _, r := range t.all("SELECT business_date, zone_id, zone_name, orders, sales_lumi, fee_lumi, attempts, absent, failed_other, door_seconds, ride_seconds "+
		"FROM analytics.daily_delivery_stats WHERE business_date BETWEEN $1 AND $2 AND ($3::int IS NULL OR store_id = $3::int) ORDER BY business_date, zone_id", from, to, scope) {
		if !counted[r.date("business_date")] {
			continue
		}
		addZone(r.i("zone_id"), r.s("zone_name"))
		k := bucketStart(r.date("business_date"), grain)
		if byStart[k] == nil {
			byStart[k] = &deliveryAgg{}
		}
		for _, a := range []*deliveryAgg{total, byStart[k], byZone[r.i("zone_id")]} {
			a.add(r)
		}
	}

	for _, b := range bucketPoints(days.points, grain) {
		p := analyticsDeliveryPointOut{Start: b.start.String(), State: b.state}
		if b.orders != nil { // 休業・未集計の点は、値を出さない
			a := byStart[b.start]
			if a == nil {
				a = &deliveryAgg{}
			}
			pickup, delivery := *b.orders-a.orders, a.orders
			p.PickupOrders, p.DeliveryOrders = &pickup, &delivery
			p.OrderToDoor, p.Ride = durationOf(a.door), durationOf(a.ride)
		}
		out.Points = append(out.Points, p)
	}
	out.Total = analyticsDeliveryTotalOut{
		Orders: days.orders, PickupOrders: days.orders - total.orders, DeliveryOrders: total.orders, DeliverySharePct: percentOf(total.orders, days.orders),
		DeliverySalesLumi: total.sales, DeliveryFeeLumi: total.fee, Attempts: total.attempts, Absent: total.absent, FailedOther: total.failedOther,
		AbsenceRatePct: percentOf(total.absent, total.attempts), OrderToDoor: durationOf(total.door), Ride: durationOf(total.ride),
	}
	for _, z := range zones {
		a := byZone[z.id]
		out.Zones = append(out.Zones, analyticsDeliveryZoneOut{
			ZoneID: z.id, Name: z.name, DeliveryOrders: a.orders, DeliverySalesLumi: a.sales, Attempts: a.attempts, Absent: a.absent, FailedOther: a.failedOther,
			AbsenceRatePct: percentOf(a.absent, a.attempts), OrderToDoor: durationOf(a.door), Ride: durationOf(a.ride),
		})
	}
	for _, r := range t.all("SELECT hour::int AS hour, sum(capacity)::int AS capacity, sum(booked)::int AS booked FROM analytics.daily_delivery_slots "+
		"WHERE business_date BETWEEN $1 AND $2 AND ($3::int IS NULL OR store_id = $3::int) GROUP BY hour ORDER BY hour", from, to, scope) {
		out.Slots = append(out.Slots, analyticsDeliverySlotOut{r.i("hour"), r.i("capacity"), r.i("booked"), *percentOf(r.i("booked"), r.i("capacity"))})
	}
	return out
}
