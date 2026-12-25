package main

// 分析の決まりのうち、Python からの移植のあとに直したもの（移植そのものの一致は unit_test.go・golden_test.go）。

import (
	"fmt"
	"math/rand"
	"testing"
)

// recoverable は、画面に出る人数（区分・R×F・顧客の合計）の足し引きで、隠した人数が 1 つに決まるものを返す。
// 出る式は、区分 = R×F の行の合計（R=3 は、セルそのもの）と、顧客の合計。列（回数）の合計は、どこにも出していないので、式にならない。
// 見る人は「0 人は 0 と出る」ことも知っているので、隠したセルは 1 人以上とする。1 人ぶんを別の隠したセルへ動かしても、出る数がどれも変わらないなら、値は 1 つに決まらない。
func recoverable(counts map[[2]int]int, segs map[string]*int, cells map[[2]int]*int, totalKnown bool) []string {
	var hidden [][2]int
	for r := 3; r >= 1; r-- {
		for f := 1; f <= 3; f++ {
			if cells[[2]int{r, f}] == nil {
				hidden = append(hidden, [2]int{r, f})
			}
		}
	}
	sums := func(c map[[2]int]int) map[string]int {
		out := map[string]int{}
		for k, n := range c {
			out[segmentOf(k[0], k[1])] += n
			out["total"] += n
		}
		return out
	}
	base := sums(counts)
	movedCell, movedSeg := map[[2]int]bool{}, map[string]bool{}
	try := func(from, to *[2]int) {
		alt := map[[2]int]int{}
		for k, n := range counts {
			alt[k] = n
		}
		if from != nil {
			if alt[*from]--; alt[*from] < 1 {
				return
			}
		}
		alt[*to]++
		now := sums(alt)
		if totalKnown && now["total"] != base["total"] {
			return
		}
		for _, s := range segments {
			if segs[s] != nil && now[s] != base[s] {
				return
			}
		}
		movedCell[*to] = true
		if from != nil {
			movedCell[*from] = true
		}
		for _, s := range segments {
			if now[s] != base[s] {
				movedSeg[s] = true
			}
		}
	}
	for i := range hidden {
		try(nil, &hidden[i])
		for j := range hidden {
			if i != j {
				try(&hidden[i], &hidden[j])
			}
		}
	}
	var out []string
	for _, h := range hidden {
		if !movedCell[h] {
			out = append(out, fmt.Sprintf("R%d×F%d=%d", h[0], h[1], counts[h]))
		}
	}
	for _, s := range segments {
		if segs[s] == nil && !movedSeg[s] {
			out = append(out, fmt.Sprintf("%s=%d", s, base[s]))
		}
	}
	return out
}

func TestHiddenCustomerCountsCannotBeRecovered(t *testing.T) {
	check := func(v [9]int) { // R3F1 R3F2 R3F3 / R2F1 R2F2 R2F3 / R1F1 R1F2 R1F3
		t.Helper()
		counts := map[[2]int]int{}
		total, nonzero, rows := 0, 0, map[string]bool{}
		for i, n := range v {
			k := [2]int{3 - i/3, i%3 + 1}
			counts[k] = n
			total += n
			if n > 0 {
				nonzero++
				rows[segmentOf(k[0], k[1])] = true
			}
		}
		segs, cells := suppressCustomers(counts, minCell)
		for k, n := range counts {
			if c := cells[k]; (c != nil && *c != n) || (c == nil && n == 0) || (c != nil && 0 < n && n < minCell) {
				t.Fatalf("%v: R%d×F%d（%d 人）の出し方が違う", v, k[0], k[1], n)
			}
		}
		allShown := true
		for _, s := range segments {
			if segs[s] == nil {
				allShown = false
			} else if n := *segs[s]; 0 < n && n < minCell {
				t.Fatalf("%v: 区分 %s（%d 人）が出ている", v, s, n)
			}
		}
		// 顧客の合計は、区分を隠すと出さないが、コホートの人数の合計から分かることがあるので、知られているとみなす。
		// 例外は、隠せる相手がいない（1 つの区分だけ・全員が別々のセルに 1 人ずつ）とき
		totalKnown := allShown || (len(rows) >= 2 && total > nonzero)
		if got := recoverable(counts, segs, cells, totalKnown); len(got) > 0 {
			t.Errorf("%v: 引き算で戻せる %v", v, got)
		}
	}
	check([9]int{27, 30, 18, 12, 11, 0, 18, 3, 0}) // ダミーデータの分布（golden）
	check([9]int{3, 30, 18, 12, 11, 0, 18, 9, 0})  // 区分（ときどき）を隠すと、R×F の同じセルも隠す
	check([9]int{30, 30, 18, 1, 1, 10, 18, 9, 0})  // 1 人のセルが 2 つ: 合わせて 2 人と分かると、どちらも 1 人に決まる
	check([9]int{1, 30, 18, 1, 1, 0, 18, 9, 0})
	check([9]int{4, 0, 0, 6, 0, 0, 0, 0, 0})
	check([9]int{0, 0, 0, 3, 0, 0, 0, 0, 0})
	rnd := rand.New(rand.NewSource(1))
	pool := []int{0, 0, 1, 1, 2, 4, 5, 6, 12, 40}
	for i := 0; i < 20000 && !t.Failed(); i++ {
		var v [9]int
		for j := range v {
			v[j] = pool[rnd.Intn(len(pool))]
		}
		check(v)
	}
}

// コホートの人数も、合計（= 顧客の数）からの引き算で戻せないようにする。
func TestASmallCohortIsNotHiddenAlone(t *testing.T) {
	newTestDB(t)
	asOwner(t) // 集計の表に書く準備をする
	freezeClock(&goldenNow)
	withTx(func(tx *tx) { // 11 月が初回の 19 人のうち 16 人を、10 月が初回だったことにする（残りは 3 人）
		tx.exec("INSERT INTO analytics.customer_monthly (pseudonym_id, month, orders, spend_lumi) " +
			"SELECT pseudonym_id, '2026-10-01', 1, 500 FROM analytics.customer_monthly GROUP BY pseudonym_id HAVING min(month) = '2026-11-01' ORDER BY pseudonym_id LIMIT 16")
	})
	out := inTx(func(tx *tx) customersOut { return analyticsCustomers(tx, dateOnly{2026, 11, 26}) })
	if out.TotalCustomers == nil {
		t.Fatal("前提: 顧客の合計が出ている")
	}
	hidden, shown := []string{}, 0
	for _, r := range out.Cohorts.Rows {
		if r.Size == nil {
			hidden = append(hidden, r.Cohort)
			for _, c := range r.Cells {
				if c.Customers != nil || c.RatePct != nil || !c.Suppressed {
					t.Errorf("%s: 隠した行のセルが出ている", r.Cohort)
				}
			}
			continue
		}
		shown += *r.Size
	}
	if len(hidden) != 2 {
		t.Errorf("隠した行 %v: 顧客の合計 %d − 出ている行 %d で戻せる", hidden, *out.TotalCustomers, shown)
	}
}

// 今の期間に未集計の日があるときは、比べない（売上が足りないまま、減ったように見えるため）。
func TestSalesAreNotComparedWhenTheCurrentPeriodIsIncomplete(t *testing.T) {
	newTestDB(t)
	asOwner(t) // 集計の表に書く準備をする
	freezeClock(&goldenNow)
	today, store := dateOnly{2026, 11, 26}, 1
	sales := func() salesSeriesOut {
		return inTx(func(tx *tx) salesSeriesOut { return analyticsSales(tx, &store, today, "day", 28) })
	}
	if c := sales().Comparison; c.State != "ok" {
		t.Fatalf("前提: 全部集計済みなら比べる: %+v", c)
	}
	withTx(func(tx *tx) { // 直近 7 日の集計を流していない状態
		tx.exec("DELETE FROM analytics.daily_store_summary WHERE business_date >= '2026-11-19'")
	})
	out := sales()
	if out.Total.MissingDays != 7 {
		t.Fatalf("前提: 未集計は 7 日: %+v", out.Total)
	}
	if c := out.Comparison; c.State != "not_comparable" || c.Reason == nil || *c.Reason != "current_missing" || c.Message == nil || *c.Message == "" || c.ChangePct != nil {
		pct := pyFloat(0)
		if c.ChangePct != nil {
			pct = *c.ChangePct
		}
		t.Errorf("未集計の日があるのに比べた: state=%s change=%v", c.State, pct)
	}
}
