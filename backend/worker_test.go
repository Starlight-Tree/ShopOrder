package main

// worker の定期の処理（夜間の在庫の照合・冪等キーの掃除）と、照合のコマンドの検査。

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// captureLog は logf の出力を集める。
func captureLog(t *testing.T) *strings.Builder {
	t.Helper()
	var b strings.Builder
	old := stdLogger.Writer()
	stdLogger.SetOutput(&b)
	t.Cleanup(func() { stdLogger.SetOutput(old) })
	return &b
}

// breakBalance は、店の残高を 1 つだけ、台帳を通さずにずらす（照合が見つけるべき食い違い）。
func breakBalance() (storeID, itemID int) {
	withTx(func(tx *tx) {
		r := tx.one("UPDATE stock_balances SET on_hand = on_hand + 3 WHERE (store_id, item_id) = (SELECT store_id, item_id FROM stock_balances ORDER BY 1, 2 LIMIT 1) RETURNING store_id, item_id")
		storeID, itemID = r.i("store_id"), r.i("item_id")
	})
	return
}

func TestNightlyReconcileRunsOncePerLocalDay(t *testing.T) {
	newTestDB(t)
	t.Setenv("RECONCILE_HOUR", "3")
	storeID, itemID := breakBalance()
	out := captureLog(t)
	var job nightlyReconcile
	at := func(local string) { // 店のローカル時刻（UTC+9）
		ts, err := time.Parse("2006-01-02 15:04 -0700", local+" +0900")
		if err != nil {
			t.Fatal(err)
		}
		freezeClock(&ts)
		job.runIfDue()
	}
	at("2030-01-10 02:59")
	if out.Len() != 0 {
		t.Fatalf("時刻の前に流れた: %s", out)
	}
	at("2030-01-10 03:00")
	if got := out.String(); !strings.Contains(got, "食い違いが 1 件") || !strings.Contains(got, fmt.Sprintf("店 %d・品目 %d", storeID, itemID)) {
		t.Fatalf("食い違いを、店と品目つきで出すはず: %s", got)
	}
	out.Reset()
	at("2030-01-10 03:01")
	at("2030-01-10 23:59")
	if out.Len() != 0 {
		t.Errorf("同じ日に 2 回流れた: %s", out)
	}
	at("2030-01-11 03:00")
	if out.Len() == 0 {
		t.Error("次の日に流れない")
	}
}

func TestNightlyReconcileCanBeTurnedOffAndRejectsBadHours(t *testing.T) {
	newTestDB(t)
	breakBalance()
	out := captureLog(t)
	t.Setenv("RECONCILE_HOUR", "off")
	var job nightlyReconcile
	job.runIfDue()
	if out.Len() != 0 {
		t.Errorf("off なのに流れた: %s", out)
	}
	for _, bad := range []string{"24", "-1", "three", ""} {
		t.Setenv("RECONCILE_HOUR", bad)
		mustPanicSettings(t, func() { reconcileHour() })
	}
}

func TestReconcileReportsMismatchesWithoutChangingAnything(t *testing.T) {
	newTestDB(t)
	out := captureLog(t)
	if n := reconcileReport(); n != 0 || !strings.Contains(out.String(), "食い違いはありません") {
		t.Fatalf("seed の直後は合うはず: %d %s", n, out)
	}
	breakBalance()
	snapshot := func() string {
		return inTx(func(tx *tx) string {
			r := tx.one("SELECT (SELECT sum(on_hand) FROM stock_balances) AS b, (SELECT count(*) FROM stock_movements) AS m")
			return fmt.Sprint(r["b"], r["m"])
		})
	}
	before := snapshot()
	if n := reconcileReport(); n != 1 {
		t.Errorf("食い違い %d 件（1 件のはず）", n)
	}
	if snapshot() != before {
		t.Error("照合は、見つけるだけで直さない")
	}
}
