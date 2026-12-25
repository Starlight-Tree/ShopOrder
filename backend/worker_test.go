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

// 保存期間を過ぎた会話は、worker の巡回で、発話・ツールの記録ごと消える。期限内の会話は残る。
func TestWorkerDeletesExpiredChats(t *testing.T) {
	s := newShop(t)
	h := s.user()
	old, fresh := s.newChat(h, "residential-main"), s.newChat(h, "residential-main")
	old.say("オアシスブレンドのMをホットで2つ")
	fresh.say("こんにちは")
	withTx(func(tx *tx) {
		tx.exec("UPDATE chat_threads SET last_activity_at = $1 WHERE id = $2", utcNow().Add(-31*24*time.Hour), old.id)
	})
	workerRunOnce()
	left := func(table, column, id string) int {
		return inTx(func(tx *tx) int {
			return tx.one("SELECT count(*) AS n FROM "+table+" WHERE "+column+"::text = $1", id).i("n")
		})
	}
	for table, column := range map[string]string{"chat_threads": "id", "chat_messages": "thread_id", "chat_tool_calls": "thread_id"} {
		if n := left(table, column, old.id); n != 0 {
			t.Errorf("%s: 期限切れの行が %d 件残った", table, n)
		}
		if left(table, column, fresh.id) == 0 {
			t.Errorf("%s: 期限内の会話まで消えた", table)
		}
	}
}

// ---- 冪等キーの掃除 ----

func TestIdempotencyKeysAreSweptOnlyWhenEnabledAndOld(t *testing.T) {
	s := newShop(t)
	v := s.variant("americano", "M", "hot")
	oldUser, freshUser := s.user(), s.user()
	oldOrder := s.order(oldUser, "rock-plaza", [][2]int{{v, 1}})
	s.order(freshUser, "rock-plaza", [][2]int{{v, 1}})
	withTx(func(tx *tx) {
		tx.exec("DELETE FROM idempotency_keys WHERE user_id NOT IN (SELECT id FROM users WHERE auth_user_id = ANY($1))", []string{"dev:" + oldUser["X-Dev-User"], "dev:" + freshUser["X-Dev-User"]})
		tx.exec("UPDATE idempotency_keys SET created_at = $1 WHERE user_id = (SELECT id FROM users WHERE auth_user_id = $2)", utcNow().Add(-idempotencyKeep-time.Minute), "dev:"+oldUser["X-Dev-User"])
	})
	keys := func() int {
		return inTx(func(tx *tx) int { return tx.one("SELECT count(*) AS n FROM idempotency_keys").i("n") })
	}
	sweepRun() // 既定は off
	if n := keys(); n != 2 {
		t.Fatalf("既定（off）で消えた: 残り %d", n)
	}
	t.Setenv("IDEMPOTENCY_SWEEP", "on")
	sweepRun()
	if n := keys(); n != 1 {
		t.Errorf("保持期間を過ぎた 1 件だけが消えるはず: 残り %d", n)
	}
	if code := s.getJSON("/api/orders/"+oldOrder["public_id"].(string), oldUser, nil); code != 200 {
		t.Errorf("注文は消えない: %d", code)
	}
}

// キーを消したあとに同じキーで送り直されても、二重の注文にも 500 にもしない（orders にも UNIQUE (user_id, idempotency_key) がある）。
func TestAResentKeyAfterTheSweepDoesNotCreateAnotherOrder(t *testing.T) {
	s := newShop(t)
	h := s.user()
	lines := [][2]int{{s.variant("americano", "M", "hot"), 1}}
	first := s.proposal(h, "rock-plaza", lines)
	keyed := withHeader(h, "Idempotency-Key", "sweep-resend-0001")
	s.must("POST", "/api/orders", keyed, map[string]any{"proposal_id": first["id"]}, 201)
	withTx(func(tx *tx) { tx.exec("DELETE FROM idempotency_keys WHERE key = 'sweep-resend-0001'") })
	second := s.proposal(h, "rock-plaza", lines)
	for name, id := range map[string]any{"同じ許可証": first["id"], "新しい許可証": second["id"]} {
		code, b, _ := s.do("POST", "/api/orders", keyed, map[string]any{"proposal_id": id})
		if code != 422 || !strings.Contains(string(b), `"code":"idempotency_conflict"`) {
			t.Errorf("%s: %d %s", name, code, b)
		}
	}
	var orders []any
	s.getJSON("/api/orders", h, &orders)
	if len(orders) != 1 {
		t.Errorf("注文 %d 件（1 件のはず）", len(orders))
	}
}
