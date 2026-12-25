package main

// ダミーの履歴の宅配（`api seed --reset --history --delivery` のときだけ）。**すべてダミー。**
//
//   - 店頭の履歴（seedhistory.go）の注文の一部を、宅配に変える。新しい注文は足さない。乱数は別の種から引くので、顧客・来店の日時・頼んだ品は、店頭だけのときと同じ
//   - 変わるもの: 合計（送料が付く）、調理を始める時刻（枠に合わせて遅らせる。在庫が減る時刻が動くので、補充の量と売り切れが少し変わる）、届けられずに取り消した注文
//   - 宅配をするのは、配達員がいる店だけ（store_zones）。住所の区画・最低注文額・枠の締めと上限（1 枠 4 件）は、本物の注文と同じ決まり（deliveryrules.go）
//   - 状態の履歴（order_events）と配達の行（deliveries）は、本物の操作（dispatch.go）が残すものと同じ形。ただし、終わった配達なので、暗証コードは作らない
//   - 今日の分は、もう届いたものだけ。まだ届かないはずの注文は、店頭のままにする

import (
	"fmt"
	"math"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	historyDeliveryDays = 60 // 宅配を始めた日（今日からの日数）。宅配は後から足した機能なので、それより前は店頭だけ
	deliveryShareFirst  = 0.35
	deliveryShareLast   = 0.65 // 始めた日から今日まで、少しずつ増やす（最低注文額を満たす注文のうちの割合）
	deliveryFailRate    = 0.08 // 届けに行って、渡せなかった割合
	deliveryGiveUpRate  = 0.20 // 渡せなかったあとに、再配達せずに取り消す割合
	undeliveredReason   = "お届けできず取消し"
)

var deliveryFailures = []struct {
	reason string
	weight int
}{{"absent", 7}, {"cannot_receive", 2}, {"other", 1}}

type hZone struct {
	id, fee, minOrder, baseMinutes int
	freeOver                       *int
}

type hSlotKey struct {
	store int
	start time.Time
}

// hAttempt は 1 回の配達。failure が空なら、ended は届いた時刻。
type hAttempt struct {
	slot                                       time.Time
	start, assigned, pickedUp, departed, ended time.Time // start は、調理（再配達なら、割り当ての待ち）を始める時刻
	failure                                    string
}

type hDelivery struct {
	zone        hZone
	fee         int
	courierID   int
	slot        time.Time  // 最後に選んだ枠
	attempts    []hAttempt // 届ける前に取り消した注文は、空
	redeliverAt time.Time  // 渡せなかったあと、再配達か取消しを決めた時刻
	cancelled   bool       // 渡せずに取り消した
}

// historyDeliveries は、履歴を作る間の宅配の状態。時刻は、seedhistory.go と同じ、店のローカル時刻（UTC として持つ）。
type historyDeliveries struct {
	zones    map[int]hZone        // 区画 ID →
	served   map[int]map[int]bool // 店 → 届ける区画
	couriers map[int][]int        // 店 → 配達員
	homeZone map[int]int          // 顧客の番号 → 住所の区画
	closures map[[2]any]bool
	firstDay dateOnly
	today    dateOnly
	asOf     time.Time
	taken    map[hSlotKey]int // 枠の埋まり（渡せなかった配達も、その枠は使ったので数える）
	booked   map[hSlotKey]int // 終わったあとに残る予約（再配達・取消しで戻した枠は、数えない）
}

func newHistoryDeliveries(t *tx, stores map[int]hStore, customers []hCustomer, closures map[[2]any]bool, today dateOnly, asOf time.Time) *historyDeliveries {
	h := &historyDeliveries{
		zones: map[int]hZone{}, served: map[int]map[int]bool{}, couriers: map[int][]int{}, homeZone: map[int]int{}, closures: closures,
		firstDay: today.addDays(-historyDeliveryDays), today: today, asOf: asOf, taken: map[hSlotKey]int{}, booked: map[hSlotKey]int{},
	}
	zoneOf := map[int]int{} // エリア → 区画
	for _, r := range t.all("SELECT " + zoneColumns + " FROM delivery_zones") {
		h.zones[r.i("id")] = hZone{r.i("id"), r.i("fee_lumi"), r.i("min_order_lumi"), r.i("base_minutes"), r.iN("free_over_lumi")}
		zoneOf[r.i("area_code")] = r.i("id")
	}
	for _, r := range t.all("SELECT store_id, zone_id FROM store_zones") {
		if h.served[r.i("store_id")] == nil {
			h.served[r.i("store_id")] = map[int]bool{}
		}
		h.served[r.i("store_id")][r.i("zone_id")] = true
	}
	for _, r := range t.all("SELECT store_id, staff_id FROM couriers ORDER BY staff_id") {
		h.couriers[r.i("store_id")] = append(h.couriers[r.i("store_id")], r.i("staff_id"))
	}
	for _, c := range customers { // 住所は、よく行く店のエリアか、その隣
		area := stores[c.home[0]].area
		if historyRng("address", c.idx).random() < 0.3 {
			area = deliveryNeighbor(area)
		}
		h.homeZone[c.idx] = zoneOf[area]
	}
	return h
}

func (h *historyDeliveries) share(day dateOnly) float64 {
	return deliveryShareFirst + (deliveryShareLast-deliveryShareFirst)*float64(day.daysSince(h.firstDay))/historyDeliveryDays
}

// daySlots はその日の枠の開始。休みの日は空。
func (h *historyDeliveries) daySlots(store hStore, day dateOnly) []time.Time {
	if (store.closedWeekday != nil && *store.closedWeekday == day.isoWeekday()) || h.closures[[2]any{store.id, day}] {
		return nil
	}
	clock := func(minutes int) string { return fmt.Sprintf("%02d:%02d:00", minutes/60, minutes%60) }
	var out []time.Time
	for _, s := range slotGrid(clock(store.openMin), clock(store.closeMin), store.lastOrderMin, day, 0) {
		out = append(out, s.start)
	}
	return out
}

// openSlots は now に選べる、その日の枠（締め前で、満席でないもの）。
func (h *historyDeliveries) openSlots(store hStore, day dateOnly, now time.Time) []time.Time {
	var out []time.Time
	for _, start := range h.daySlots(store, day) {
		if slotUnavailableReason(start, h.taken[hSlotKey{store.id, start}], slotCapacity, now) == nil {
			out = append(out, start)
		}
	}
	return out
}

// chooseSlot は顧客が選ぶ枠。多くは当日のいちばん早い枠、ときどき少し後の枠か、次の営業日の枠。選べなければ false（店頭のまま）。
func (h *historyDeliveries) chooseSlot(rng *pyRandom, store hStore, placed time.Time) (time.Time, bool) {
	today := h.openSlots(store, dateOf(placed), placed)
	roll := rng.random()
	if roll < 0.08 || (len(today) == 0 && roll < 0.35) {
		for n := 1; n <= 3; n++ {
			if slots := h.openSlots(store, dateOf(placed).addDays(n), placed); len(slots) > 0 {
				return slots[rng.randbelow(min(len(slots), 12))], true
			}
		}
		return time.Time{}, false
	}
	switch {
	case len(today) == 0:
		return time.Time{}, false
	case roll < 0.30:
		return today[rng.randbelow(min(len(today), 5))], true
	}
	return today[0], true
}

// nextSlot は再配達の枠（選べる中で最も早いもの）。
func (h *historyDeliveries) nextSlot(store hStore, now time.Time) (time.Time, bool) {
	for n := 0; n <= slotDaysAhead; n++ {
		if slots := h.openSlots(store, dateOf(now).addDays(n), now); len(slots) > 0 {
			return slots[0], true
		}
	}
	return time.Time{}, false
}

// attempt は 1 回の配達の時刻。枠に合うように、出発から逆算して始める（from と、その日の開店より前には始めない）。
func (h *historyDeliveries) attempt(rng *pyRandom, store hStore, zone hZone, slot, from time.Time, prep time.Duration) hAttempt {
	seconds := func(lo, hi int) time.Duration { return time.Duration(rng.randint(lo, hi)) * time.Second }
	base := time.Duration(zone.baseMinutes) * time.Minute
	assign, pickup, leave := seconds(60, 240), seconds(60, 360), seconds(30, 120)
	start := slot.Add(seconds(5*60, 25*60) - base - prep - assign - pickup - leave)
	opening := dateOf(slot).time().Add(time.Duration(store.openMin) * time.Minute)
	for _, earliest := range []time.Time{from, opening} {
		if start.Before(earliest) {
			start = earliest
		}
	}
	a := hAttempt{slot: slot, start: start, assigned: start.Add(prep + assign)}
	a.pickedUp = a.assigned.Add(pickup)
	a.departed = a.pickedUp.Add(leave)
	ride := base.Seconds() * math.Min(1.6, math.Max(0.7, rng.gauss(1, 0.15)))
	a.ended = a.departed.Add(time.Duration(ride) * time.Second)
	if rng.random() < 0.08 { // 道が混んだ・届け先を探した
		a.ended = a.ended.Add(seconds(8*60, 25*60))
	}
	if rng.random() < deliveryFailRate {
		weights := make([]int, len(deliveryFailures))
		for i, f := range deliveryFailures {
			weights[i] = f.weight
		}
		a.failure = deliveryFailures[rng.choicesIndex(weights)].reason
		a.ended = a.ended.Add(seconds(3*60, 8*60)) // 待ってから、あきらめる
	}
	return a
}

// convert は、受け付けた注文を宅配に変えるなら、その中身を返し、times（調理から先の時刻）を書き換える。変えないなら nil で、times には触らない。
func (h *historyDeliveries) convert(p hPlan, store hStore, subtotal int, times map[string]time.Time) *hDelivery {
	zone := h.zones[h.homeZone[p.customer]]
	day := dateOf(p.placed)
	if day.before(h.firstDay) || !h.served[store.id][zone.id] || !meetsMinimum(subtotal, zone.minOrder) {
		return nil
	}
	rng := historyRng("delivery", p.keyString(), p.storeID)
	if rng.random() >= h.share(day) {
		return nil
	}
	slot, ok := h.chooseSlot(rng, store, p.placed)
	if !ok {
		return nil
	}
	couriers := h.couriers[store.id]
	d := &hDelivery{zone: zone, fee: deliveryFee(zone.fee, zone.freeOver, subtotal), courierID: couriers[rng.choiceIndex(len(couriers))], slot: slot}
	if p.outcome != "completed" {
		return d // 届ける前の取消し（枠は戻る）
	}
	prep := times["ready"].Sub(times["preparing"])
	last := h.attempt(rng, store, zone, slot, times["preparing"], prep)
	d.attempts = []hAttempt{last}
	finished := last.ended
	if last.failure != "" {
		d.redeliverAt = last.ended.Add(time.Duration(rng.randint(5, 40)) * time.Minute)
		next, found := h.nextSlot(store, d.redeliverAt)
		if !found || rng.random() < deliveryGiveUpRate {
			d.cancelled, finished = true, d.redeliverAt
		} else {
			again := h.attempt(rng, store, zone, next, d.redeliverAt, 0)
			again.failure = "" // 2 回目は、いつも届く
			d.attempts, d.slot, finished = append(d.attempts, again), next, again.ended
		}
	}
	if finished.After(h.asOf) {
		return nil
	}
	for _, a := range d.attempts {
		h.taken[hSlotKey{store.id, a.slot}]++
	}
	first := d.attempts[0]
	times["preparing"], times["ready"] = first.start, first.start.Add(prep)
	if d.cancelled {
		delete(times, "completed")
		times["cancelled"] = finished
	} else {
		times["completed"] = finished
		h.booked[hSlotKey{store.id, d.slot}]++
	}
	return d
}

// steps は、準備完了から先の状態の履歴（dispatch.go が残すものと同じ形）。staffID は店のスタッフ。
func (d *hDelivery) steps(staffID string) []hStep {
	courier := strconv.Itoa(d.courierID)
	var out []hStep
	for i, a := range d.attempts {
		if i > 0 {
			out = append(out, hStep{"delivery_failed", "ready", "staff", staffID, "redelivery", d.redeliverAt})
		}
		out = append(out,
			hStep{"ready", "assigned", "staff", staffID, "courier:" + courier, a.assigned},
			hStep{"assigned", "picked_up", "staff", courier, nil, a.pickedUp},
			hStep{"picked_up", "delivering", "staff", courier, nil, a.departed})
		if a.failure != "" {
			out = append(out, hStep{"delivering", "delivery_failed", "staff", courier, a.failure, a.ended})
		} else {
			out = append(out, hStep{"delivering", "delivered", "staff", courier, nil, a.ended}, hStep{"delivered", "completed", "system", nil, nil, a.ended})
		}
	}
	if d.cancelled {
		out = append(out, hStep{"delivery_failed", "cancelled", "staff", staffID, undeliveredReason, d.redeliverAt})
	}
	return out
}

// write は、宅配を始めた日から今日までの枠と、配達の行を入れる。orderIDs は、公開 ID → 注文の ID。戻り値は配達の件数。
func (h *historyDeliveries) write(t *tx, accepted []*hOrder, stores map[int]hStore, orderIDs map[string]int32, toUTC func(time.Time) time.Time) int {
	var storeIDs, booked []int
	var starts []time.Time
	for storeID := range h.served {
		for day := h.firstDay; !h.today.before(day); day = day.addDays(1) {
			for _, start := range h.daySlots(stores[storeID], day) {
				storeIDs, starts, booked = append(storeIDs, storeID), append(starts, toUTC(start)), append(booked, h.booked[hSlotKey{storeID, start}])
			}
		}
	}
	// 今日の枠は、seedDelivery がもう作っている（予約は 0）
	t.exec("INSERT INTO delivery_slots (store_id, starts_at, ends_at, capacity, booked) "+
		"SELECT s, at, at + make_interval(mins => $4::int), $5::int, n FROM unnest($1::bigint[], $2::timestamptz[], $3::bigint[]) AS u(s, at, n) ORDER BY at, s "+
		"ON CONFLICT (store_id, starts_at) DO UPDATE SET booked = EXCLUDED.booked", storeIDs, starts, booked, slotMinutes, slotCapacity)
	slotIDs := map[hSlotKey]int64{}
	for _, r := range t.all("SELECT id, store_id, starts_at FROM delivery_slots") {
		slotIDs[hSlotKey{r.i("store_id"), r.t("starts_at").UTC()}] = r.i64("id")
	}
	var rows [][]any
	for _, o := range accepted {
		d := o.delivery
		if d == nil {
			continue
		}
		status := "cancelled"
		var courier, assigned, pickedUp, departed, delivered, failed, failure any
		if n := len(d.attempts); n > 0 {
			a := d.attempts[n-1]
			courier, assigned, pickedUp, departed = int32(d.courierID), toUTC(a.assigned), toUTC(a.pickedUp), toUTC(a.departed)
			if d.cancelled {
				failed, failure = toUTC(a.ended), a.failure
			} else {
				status, delivered = "delivered", toUTC(a.ended)
			}
		}
		rows = append(rows, []any{orderIDs[o.publicID], int32(o.plan.storeID), int32(d.zone.id), slotIDs[hSlotKey{o.plan.storeID, toUTC(d.slot)}], courier, status,
			int16(max(1, len(d.attempts))), "自宅", fmt.Sprintf("ダミーの住所 %03d", o.plan.customer), assigned, pickedUp, departed, delivered, failed, failure, toUTC(o.times["placed"])})
	}
	if _, err := t.t.CopyFrom(t.ctx, pgx.Identifier{"deliveries"}, []string{"order_id", "store_id", "zone_id", "slot_id", "courier_id", "status", "attempt",
		"address_label", "address_line", "assigned_at", "picked_up_at", "departed_at", "delivered_at", "failed_at", "failure_reason", "created_at"}, pgx.CopyFromRows(rows)); err != nil {
		panic(dbError{err})
	}
	return len(rows)
}
