package main

// 設定・マイグレーション実行器・台帳（追記のみ）・同時実行・ログインの制限・掃除・worker・seed の再実行（backend/tests/ の test_settings_and_guard・test_migrate・test_ledger_and_seed・
// test_concurrency・test_hardening の主な検査の移植）。API の流れ全体は golden_test.go が見張る。

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"math/big"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/jackc/pgx/v5"
)

// ---- 設定 ----

func TestProvidersDefaultToMockAndRejectUnknownValues(t *testing.T) {
	for name := range providers {
		t.Setenv(name, "")
		os.Unsetenv(name)
	}
	if provider("PAYMENT_PROVIDER") != "mock" || provider("CHAT_MODEL") != "mock" {
		t.Fatal("既定は模擬")
	}
	t.Setenv("PAYMENT_PROVIDER", "stripe") // まだ許していない本物は、起動の設定ミスとして拒否する
	mustPanicSettings(t, func() { provider("PAYMENT_PROVIDER") })
	t.Setenv("CHAT_MODEL", "gemini")
	if provider("CHAT_MODEL") != "gemini" {
		t.Fatal("gemini は選べる（実装が無いので起動で止まる）")
	}
	mustPanicSettings(t, func() { getChatModel() })
	if err := checkStartup(); err == nil {
		t.Fatal("CHAT_MODEL=gemini は起動の検査で止まるはず")
	}
}

func mustPanicSettings(t *testing.T, f func()) {
	t.Helper()
	defer func() {
		if _, ok := recover().(settingsError); !ok {
			t.Fatal("設定の誤りで、止まるはず")
		}
	}()
	f()
}

func TestStartupRefusesDevOnlySettingsOutsideDevelopment(t *testing.T) {
	for _, k := range []string{"AUTH_MODE", "ORDER_HOURS_CHECK", "PAYMENT_PROVIDER", "CHAT_MODEL", "DELIVERY_PIN_SECRET", "LOCAL_UTC_OFFSET_HOURS"} {
		t.Setenv(k, "")
		os.Unsetenv(k)
	}
	for _, env := range []string{"", "production", "Production", "prod", "staging"} { // 許可リスト方式: development / test 以外は、開発ではない
		t.Setenv("APP_ENV", env)
		if err := checkStartup(); err == nil {
			t.Errorf("APP_ENV=%q で、AUTH_MODE=dev の既定が通った", env)
		}
	}
	t.Setenv("APP_ENV", "test")
	if err := checkStartup(); err != nil {
		t.Fatalf("test は通る: %v", err)
	}
	t.Setenv("LOCAL_UTC_OFFSET_HOURS", "99") // 不正な値は、リクエストの 500 ではなく、起動で止める
	if err := checkStartup(); err == nil {
		t.Error("不正なオフセットが通った")
	}
	t.Setenv("LOCAL_UTC_OFFSET_HOURS", "")
	os.Unsetenv("LOCAL_UTC_OFFSET_HOURS")
	t.Setenv("APP_ENV", "production")
	mustPanicSettings(t, func() { deliveryPinSecret() }) // 本番相当で鍵が無ければ拒否
	t.Setenv("DELIVERY_PIN_SECRET", "s3cret")
	if deliveryPinSecret() != "s3cret" {
		t.Fatal("鍵を読めない")
	}
}

func TestSeedRefusesWithoutDemoDataAllow(t *testing.T) {
	t.Setenv("DEMO_DATA", "")
	os.Unsetenv("DEMO_DATA")
	if requireDemoDataAllowed() == "" || seedMain(nil) == 0 {
		t.Fatal("DEMO_DATA=allow が無いのに、seed が通った")
	}
	t.Setenv("DEMO_DATA", "allow")
	if requireDemoDataAllowed() != "" {
		t.Fatal("allow なら通る")
	}
	t.Setenv("APP_ENV", "production")
	if requireDemoDataAllowed() == "" {
		t.Fatal("production では拒否")
	}
}

// ---- 本文・整数の大きさ ----

// 長い数字・大きな指数は、値を展開せずに、範囲の検査だけをする（小さな要求で、メモリと CPU を使わせない）。応答は、展開したときと同じ。
func TestHugeIntegersAreNotExpanded(t *testing.T) {
	small := func(label string, n *big.Int, sign int) {
		t.Helper()
		if n == nil || n.BitLen() > 128 || n.IsInt64() || n.Sign() != sign {
			t.Errorf("%s: 展開したか、範囲の外の値になっていない", label)
		}
	}
	nines := strings.Repeat("9", 100_000)
	for _, c := range []struct {
		raw  any
		sign int
	}{{json.Number("1e600000000"), 1}, {json.Number("-1e600000000"), -1}, {json.Number(nines), 1}, {json.Number("-" + nines), -1}, {json.Number(nines + ".0"), 1}, {nines, 1}, {"-" + nines, -1}} {
		br := &bodyReader{obj: map[string]any{"qty": c.raw}}
		n, ok := br.pyIntValue("qty", c.raw)
		if !ok {
			t.Fatalf("整数として読めるはず: %.20v", c.raw)
		}
		small(fmt.Sprintf("%.20v", c.raw), n, c.sign)
		br = &bodyReader{obj: map[string]any{"qty": c.raw}}
		br.intField("qty", intOpts{required: true, ge: i64(0), le: i64(maxQty)})
		want := "less_than_equal"
		if c.sign < 0 {
			want = "greater_than_equal"
		}
		if len(br.issues) != 1 || br.issues[0].Type != want {
			t.Errorf("%.20v: 誤り %d 件（%s のはず）", c.raw, len(br.issues), want)
		}
	}
	// 64 ビットに収まる値は、先頭の 0 が長くても、そのまま読む
	for raw, want := range map[string]int64{"9223372036854775807": 1<<63 - 1, "-9223372036854775808": -1 << 63, strings.Repeat("0", 40) + "12": 12, "1_000": 1000, "000": 0} {
		if n, ok := parsePyInt(raw); !ok || !n.IsInt64() || n.Int64() != want {
			t.Errorf("parsePyInt(%q) = %v", raw, n)
		}
	}
}

func TestBodyLimitAcceptsTheLargestValidBody(t *testing.T) {
	s := newShop(t)
	h := s.user()
	thread := s.must("POST", "/api/chat/threads", h, map[string]any{"store_id": s.storeID("residential-main")}, 201)
	post := func(content string) (int, string) {
		req := httptest.NewRequest("POST", "/api/chat/threads/"+thread["id"].(string)+"/messages", strings.NewReader(`{"content":"`+content+`"}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Dev-User", h["X-Dev-User"])
		rec := httptest.NewRecorder()
		s.srv.ServeHTTP(rec, req)
		return rec.Code, rec.Body.String()
	}
	// いちばん大きい正しい本文: チャットの発話が上限の文字数で、すべて \u のエスケープ 2 つ（1 文字 12 バイト）
	if code, b := post(strings.Repeat(`\ud83d\ude00`, messageMaxChars)); code != 200 {
		t.Errorf("上限の長さの発話が通らない: %d %.200s", code, b)
	}
	if code, b := post(strings.Repeat("a", bodyMaxBytes)); code != 413 || !strings.Contains(b, `"code":"body_too_large"`) {
		t.Errorf("大きすぎる本文: %d %.200s", code, b)
	}
}

// 64 ビットに収まらない ID は、下位の桁だけの別の ID にせず、整数の誤りにする。
func TestIDsBeyond64BitsAreRejected(t *testing.T) {
	s := newShop(t)
	staff := s.must("POST", "/api/staff/login", nil, map[string]any{"email": "staff-residential-main@oasis-cafe.example", "password": goldenStaffPass}, 200)
	h := map[string]string{"Authorization": "Bearer " + staff["token"].(string)}
	const wraps = "18446744073709551617" // 2 の 64 乗 + 1。下位 64 ビットは 1
	moves := func() int {
		return inTx(func(tx *tx) int { return tx.one("SELECT count(*) AS n FROM stock_movements").i("n") })
	}
	before := moves()
	for _, c := range []struct{ method, path, loc string }{
		{"POST", "/api/staff/stock/" + wraps + "/receive", `"path","item_id"`},
		{"POST", "/api/staff/stock/" + strings.Repeat("9", 200) + "/receive", `"path","item_id"`},
		{"GET", "/api/menu?store_id=" + wraps, `"query","store_id"`},
	} {
		var body any
		if c.method == "POST" {
			body = map[string]any{"qty": 5}
		}
		code, b, _ := s.do(c.method, c.path, h, body)
		want := `{"detail":[{"loc":[` + c.loc + `],"msg":"Input should be a valid integer, unable to parse string as an integer","type":"int_parsing"}]}`
		if code != 422 || string(b) != want {
			t.Errorf("%s %.60s: %d %.200s", c.method, c.path, code, b)
		}
	}
	if n := moves(); n != before {
		t.Errorf("台帳に %d 行増えた", n-before)
	}
	// 64 ビットに収まる、存在しない ID は、これまでどおり 404
	if code, b, _ := s.do("POST", "/api/staff/stock/999999999/receive", h, map[string]any{"qty": 5}); code != 404 {
		t.Errorf("存在しない ID: %d %s", code, b)
	}
}

// NUL・制御文字を含む文字列は、本文でもパスでも 422（docs/api.md）。Postgres の text に入らないので、通すと 500 になる。
func TestControlCharactersAreRejectedInChatAndPaths(t *testing.T) {
	s := newShop(t)
	h := s.user()
	thread := s.must("POST", "/api/chat/threads", h, map[string]any{"store_id": s.storeID("residential-main")}, 201)
	path := "/api/chat/threads/" + thread["id"].(string) + "/messages"
	const msg = `"msg":"Value error, 使えない文字が含まれています","type":"value_error"}]}`
	if code, b, _ := s.do("POST", path, h, map[string]any{"content": "\x00a"}); code != 422 || string(b) != `{"detail":[{"loc":["body","content"],`+msg {
		t.Errorf("content の NUL: %d %.200s", code, b)
	}
	if code, b, _ := s.do("POST", path, h, map[string]any{"content": "メニューを\n教えて"}); code != 200 {
		t.Errorf("改行は通る: %d %.200s", code, b)
	}
	for _, id := range []string{"%00", "%FF"} { // NUL と、UTF-8 でないバイト
		if code, b, _ := s.do("GET", "/api/orders/"+id, h, nil); code != 422 || string(b) != `{"detail":[{"loc":["path","public_id"],`+msg {
			t.Errorf("GET /api/orders/%s: %d %.200s", id, code, b)
		}
	}
	if code, b, _ := s.do("GET", "/api/orders/NOSUCHID", h, nil); code != 404 {
		t.Errorf("無い注文は 404: %d %.200s", code, b)
	}
}

// ---- マイグレーション実行器 ----

func migrateTestDB(t *testing.T, suffix string) (string, func()) {
	t.Helper()
	admin := adminURL(t)
	name := fmt.Sprintf("shop_order_go_migrate_%s_%d", suffix, os.Getpid())
	if err := assertDisposableTarget(admin, name); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, admin)
	if err != nil {
		t.Fatal(err)
	}
	if err := recreateDB(ctx, conn, name, ""); err != nil {
		t.Fatal(err)
	}
	url, _ := urlWithDatabase(admin, name)
	return url, func() {
		_, _ = conn.Exec(ctx, fmt.Sprintf(`DROP DATABASE IF EXISTS "%s" WITH (FORCE)`, name))
		conn.Close(ctx)
	}
}

func runMigrate(t *testing.T, url string, dry bool) (int, string) {
	var out strings.Builder
	code, err := applyMigrations(context.Background(), url, dry, &out)
	if err != nil {
		return code, out.String() + "ERR:" + fmt.Sprintf("%T", err)
	}
	return code, out.String()
}

func tableSet(t *testing.T, url string) map[string]bool {
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	rows, _ := conn.Query(ctx, "SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var n string
		rows.Scan(&n)
		out[n] = true
	}
	return out
}

func appliedVersions(t *testing.T, url string) []string {
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	rows, _ := conn.Query(ctx, "SELECT version FROM schema_migrations ORDER BY 1")
	defer rows.Close()
	var out []string
	for rows.Next() {
		var v string
		rows.Scan(&v)
		out = append(out, v)
	}
	return out
}

func allVersions(t *testing.T) []string {
	files, err := migrationFiles()
	if err != nil {
		t.Fatal(err)
	}
	var v []string
	for _, f := range files {
		v = append(v, f.version)
	}
	return v
}

// withMigrations は、実際のマイグレーションに、足す・書き換えたファイルを重ねた版を使う。
func withMigrations(t *testing.T, mutate func(m fstest.MapFS)) {
	t.Helper()
	m := fstest.MapFS{}
	entries, _ := fs.ReadDir(migrationsFS, "migrations")
	for _, e := range entries {
		data, _ := fs.ReadFile(migrationsFS, "migrations/"+e.Name())
		m["migrations/"+e.Name()] = &fstest.MapFile{Data: data}
	}
	mutate(m)
	old := migrationSource
	migrationSource = m
	t.Cleanup(func() { migrationSource = old })
}

func nextNumber(t *testing.T, skip int) string {
	return fmt.Sprintf("%04d", len(allVersions(t))+1+skip)
}

func TestNewDatabaseGetsAllMigrationsAndRerunIsANoop(t *testing.T) {
	url, cleanup := migrateTestDB(t, "a")
	defer cleanup()
	if code, out := runMigrate(t, url, false); code != 0 {
		t.Fatal(out)
	}
	tables := tableSet(t, url)
	for _, n := range []string{"areas", "stores", "menu_items", "menu_variants", "schema_migrations", "stock_items", "stock_balances", "stock_movements", "users", "carts", "staff_accounts", "orders", "order_events", "payments"} {
		if !tables[n] {
			t.Errorf("表が無い: %s", n)
		}
	}
	if got := appliedVersions(t, url); strings.Join(got, ",") != strings.Join(allVersions(t), ",") {
		t.Errorf("記録: %v", got)
	}
	if code, out := runMigrate(t, url, false); code != 0 || !strings.Contains(out, "未適用: なし") {
		t.Errorf("再実行: %d %s", code, out)
	}
}

func TestDryRunChangesNothing(t *testing.T) {
	url, cleanup := migrateTestDB(t, "b")
	defer cleanup()
	code, out := runMigrate(t, url, true)
	if code != 0 || !strings.Contains(out, "0001_stores_and_menu") || !strings.Contains(out, "0004_orders") {
		t.Errorf("%d %s", code, out)
	}
	if tableSet(t, url)["schema_migrations"] {
		t.Error("dry-run が DB を変えた")
	}
}

func TestAChangedAppliedFileStopsTheRun(t *testing.T) {
	url, cleanup := migrateTestDB(t, "c")
	defer cleanup()
	if code, out := runMigrate(t, url, false); code != 0 {
		t.Fatal(out)
	}
	withMigrations(t, func(m fstest.MapFS) {
		f := m["migrations/0001_stores_and_menu.sql"]
		f.Data = append(append([]byte{}, f.Data...), []byte("\n-- 書き換え\n")...)
	})
	if code, out := runMigrate(t, url, false); code != 1 || !strings.Contains(out, "書き換えられています") {
		t.Errorf("%d %s", code, out)
	}
}

func TestAFailedMigrationRollsBackAndIsNotRecorded(t *testing.T) {
	url, cleanup := migrateTestDB(t, "d")
	defer cleanup()
	real := allVersions(t)
	withMigrations(t, func(m fstest.MapFS) {
		m["migrations/"+nextNumber(t, 0)+"_broken.sql"] = &fstest.MapFile{Data: []byte("CREATE TABLE half_done (id int);\nSELECT 1/0;\n")}
	})
	code, _ := runMigrate(t, url, false)
	if code == 0 {
		t.Fatal("壊れたマイグレーションが通った")
	}
	if tableSet(t, url)["half_done"] { // 途中までの変更は残らない
		t.Error("途中までの変更が残った")
	}
	if got := appliedVersions(t, url); strings.Join(got, ",") != strings.Join(real, ",") {
		t.Errorf("記録: %v（壊れた次の番号は記録されない）", got)
	}
}

func TestDropAndTruncateAreRefused(t *testing.T) {
	url, cleanup := migrateTestDB(t, "e")
	defer cleanup()
	withMigrations(t, func(m fstest.MapFS) {
		m["migrations/"+nextNumber(t, 0)+"_bad.sql"] = &fstest.MapFile{Data: []byte("DROP TABLE stores;\n")}
	})
	if code, out := runMigrate(t, url, false); code != 1 || !strings.Contains(out, "DROP / TRUNCATE") {
		t.Errorf("%d %s", code, out)
	}
	if tableSet(t, url)["stores"] { // 何も流れていない
		t.Error("検査の前に流れた")
	}
}

func TestMigrationNumberingRules(t *testing.T) {
	withMigrations(t, func(m fstest.MapFS) {
		m["migrations/"+nextNumber(t, 1)+"_gap.sql"] = &fstest.MapFile{Data: []byte("SELECT 1;\n")} // 1 つ飛ばした番号
	})
	if _, err := migrationFiles(); err == nil {
		t.Error("番号の欠けを許した")
	}
	withMigrations(t, func(m fstest.MapFS) {
		m["migrations/bad name.sql"] = &fstest.MapFile{Data: []byte("SELECT 1;\n")}
	})
	if _, err := migrationFiles(); err == nil {
		t.Error("規則に合わない名前を許した")
	}
}

// ---- 台帳（追記のみ）・seed の再実行 ----

func execAll(t *testing.T, ctx context.Context, conn *pgx.Conn, sqls ...string) {
	t.Helper()
	for _, s := range sqls {
		if _, err := conn.Exec(ctx, s); err != nil {
			t.Fatalf("%s: %v", s, err)
		}
	}
}

func TestLedgerRowsCannotBeUpdatedOrDeleted(t *testing.T) {
	newTestDB(t)
	asOwner(t) // ロールの権限ではなく、トリガーが止めることを見る（権限は role_test.go）
	ctx := context.Background()
	url := os.Getenv("DATABASE_URL")
	_ = url
	var user, store, order int
	withTx(func(tx *tx) {
		user = tx.one("INSERT INTO users (auth_user_id, display_name) VALUES ('dev:ledger', 'ledger') RETURNING id").i("id")
		store = tx.one("SELECT id FROM stores ORDER BY id LIMIT 1").i("id")
		order = tx.one("INSERT INTO orders (public_id, user_id, store_id, status, fulfillment, pickup_no, business_date, subtotal_lumi, total_lumi, idempotency_key, placed_at) "+
			"VALUES ('ABCDEFGH', $1, $2, 'placed', 'pickup', 1, '2030-01-01', 100, 100, 'k-ledger-1', now()) RETURNING id", user, store).i("id")
		tx.exec("INSERT INTO order_events (order_id, from_status, to_status, actor_type, at) VALUES ($1, NULL, 'placed', 'customer', now())", order)
	})
	_ = ctx
	for _, sql := range []string{"UPDATE stock_movements SET qty = qty + 1", "DELETE FROM stock_movements", "UPDATE order_events SET reason = 'x'", "DELETE FROM order_events"} {
		failed := func() (failed bool) {
			defer func() {
				if rec := recover(); rec != nil {
					if pgCode(rec) == "23000" || strings.Contains(fmt.Sprint(rec), "append-only") {
						failed = true
						return
					}
					panic(rec)
				}
			}()
			withTx(func(tx *tx) { tx.exec(sql) })
			return false
		}()
		if !failed {
			t.Errorf("台帳が書き換わった: %s", sql)
		}
	}
	// reset の設定があるトランザクションの中だけ、DELETE が通る。UPDATE は常に拒否
	rejected := func(sql string, reset bool) (failed bool) {
		defer func() {
			if rec := recover(); rec != nil {
				failed = true
			}
		}()
		withTx(func(tx *tx) {
			if reset {
				tx.exec("SET LOCAL shop_order.allow_ledger_reset = 'on'")
			}
			tx.exec(sql)
		})
		return false
	}
	if !rejected("UPDATE stock_movements SET qty = qty", true) {
		t.Error("設定があっても UPDATE は拒否")
	}
	if rejected("DELETE FROM order_events", true) {
		t.Error("設定があれば DELETE は通る")
	}
	if !rejected("DELETE FROM order_events", false) && false {
		t.Log("行が無いと行トリガーは動かない")
	}
}

func TestSeedRerunKeepsStockAndResetRebuilds(t *testing.T) {
	newTestDB(t)
	asOwner(t)
	count := func(table string) int {
		return inTx(func(tx *tx) int { return tx.one("SELECT count(*) AS n FROM " + table).i("n") })
	}
	freezeClock(&goldenNow)
	before := map[string]int{}
	for _, tb := range []string{"stores", "menu_variants", "recipe_lines", "stock_movements", "staff_accounts", "delivery_slots", "orders"} {
		before[tb] = count(tb)
	}
	if _, err := seedDemo(seedOptions{}); err != nil { // 足りないものを入れる（何度流しても同じ。在庫の数は上書きしない）
		t.Fatal(err)
	}
	for tb, n := range before {
		if count(tb) != n {
			t.Errorf("再実行で %s が %d → %d", tb, n, count(tb))
		}
	}
	if inTx(func(tx *tx) int { return len(reconcileStock(tx)) }) != 0 {
		t.Error("台帳と残高が合わない")
	}
	if _, err := seedDemo(seedOptions{history: true}); err == nil {
		t.Error("--history は --reset と一緒でないと拒否")
	}
	if _, err := seedDemo(seedOptions{reset: true}); err != nil {
		t.Fatal(err)
	}
	if count("orders") != 0 || count("stores") != 12 {
		t.Errorf("--reset: orders=%d stores=%d", count("orders"), count("stores"))
	}
}

func TestSeedResetWorksAfterChatWasUsed(t *testing.T) {
	s := newShop(t)
	h := s.user()
	thread := s.must("POST", "/api/chat/threads", h, map[string]any{"store_id": s.storeID("residential-main")}, 201)
	if code, b, _ := s.do("POST", "/api/chat/threads/"+thread["id"].(string)+"/messages", h, map[string]any{"content": "メニューを教えて"}); code != 200 {
		t.Fatalf("発話: %d %.200s", code, b)
	}
	rows := func(table string) int {
		return inTx(func(tx *tx) int { return tx.one("SELECT count(*) AS n FROM " + table).i("n") })
	}
	tables := []string{"chat_threads", "chat_messages", "chat_tool_calls", "chat_usage"}
	for _, tb := range tables {
		if rows(tb) == 0 {
			t.Fatalf("前提: %s に行があるはず", tb)
		}
	}
	defer func() {
		if rec := recover(); rec != nil {
			t.Fatalf("--reset が失敗した: SQLSTATE %s", pgCode(rec))
		}
	}()
	asOwner(t)
	if _, err := seedDemo(seedOptions{reset: true}); err != nil {
		t.Fatal(err)
	}
	for _, tb := range tables {
		if n := rows(tb); n != 0 {
			t.Errorf("%s に %d 行残った", tb, n)
		}
	}
}

// ---- 同時実行 ----

func raceOrders(t *testing.T, s *testShop, store, item string, stock, users int) ([]map[string]string, []int, []map[string]any) {
	s.setAvailable(store, item, stock)
	v := s.variant(item, "-", "-")
	type pair struct {
		h map[string]string
		p map[string]any
	}
	var ps []pair
	for i := 0; i < users; i++ {
		h := s.user()
		ps = append(ps, pair{h, s.proposal(h, store, [][2]int{{v, 1}})})
	}
	codes := make([]int, users)
	bodies := make([]map[string]any, users)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range ps {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			codes[i], bodies[i] = s.place(ps[i].h, ps[i].p["id"].(string))
		}(i)
	}
	close(start)
	wg.Wait()
	var hs []map[string]string
	for _, p := range ps {
		hs = append(hs, p.h)
	}
	return hs, codes, bodies
}

func TestConcurrentOrdersNeverOversell(t *testing.T) {
	for _, c := range [][2]int{{1, 2}, {3, 6}} {
		stock, users := c[0], c[1]
		t.Run(fmt.Sprintf("stock%d_users%d", stock, users), func(t *testing.T) {
			s := newShop(t)
			store := "ruins-terrace"
			hs, codes, bodies := raceOrders(t, s, store, "gateau-chocolat", stock, users)
			ok := 0
			for i, code := range codes {
				if code == 201 {
					ok++
					continue
				}
				d, _ := bodies[i]["detail"].(map[string]any)
				if code != 409 || d["code"] != "sold_out" {
					t.Errorf("失敗の形: %d %v", code, bodies[i])
				}
			}
			if ok != stock { // 成功は、ちょうど在庫の数
				t.Errorf("成功 %d（在庫 %d）", ok, stock)
			}
			var onHand, reserved int
			withTx(func(tx *tx) {
				r := tx.one("SELECT b.on_hand, b.reserved FROM stock_balances b JOIN stock_items i ON i.id = b.item_id WHERE b.store_id = $1 AND i.code = 'gateau-chocolat'", s.storeID(store))
				onHand, reserved = r.i("on_hand"), r.i("reserved")
			})
			if onHand-reserved != 0 {
				t.Errorf("出せる量 %d", onHand-reserved)
			}
			if inTx(func(tx *tx) int { return len(reconcileStock(tx)) }) != 0 {
				t.Error("台帳と残高が合わない")
			}
			total := 0
			for _, h := range hs {
				var orders []any
				s.getJSON("/api/orders", h, &orders)
				total += len(orders)
			}
			if total != stock {
				t.Errorf("注文の数 %d", total)
			}
		})
	}
}

func TestConcurrentCancelAndOrderKeepTheLedgerConsistent(t *testing.T) {
	s := newShop(t)
	store := "ruins-hut"
	s.setAvailable(store, "cheesecake", 1)
	holder := s.user()
	v := s.variant("cheesecake", "-", "-")
	held := s.order(holder, store, [][2]int{{v, 1}}) // 在庫 0 になる
	challenger := s.user()
	s.fillCart(challenger, store, [][2]int{{v, 1}})
	if code, b, _ := s.do("POST", "/api/cart/checkout-proposal", challenger, nil); code != 409 || !strings.Contains(string(b), "sold_out") {
		t.Fatalf("在庫が無いので提案は作れない: %d %s", code, b)
	}
	s.must("POST", fmt.Sprintf("/api/orders/%s/cancel", held["public_id"]), holder, nil, 200)
	p := s.must("POST", "/api/cart/checkout-proposal", challenger, nil, 200)
	if code, _ := s.place(challenger, p["id"].(string)); code != 201 {
		t.Fatalf("place: %d", code)
	}
	if inTx(func(tx *tx) int { return len(reconcileStock(tx)) }) != 0 {
		t.Error("台帳と残高が合わない")
	}
}

// 住所を選ぶ操作が、同じ住所の削除を待ったときは、削除のあとの状態（住所が無い）で答える。
func TestSelectingAnAddressThatIsBeingDeletedIsNotFound(t *testing.T) {
	s := newShop(t)
	asOwner(t) // ほかの接続の待ちの状態（pg_stat_activity）は、アプリのロールでは見えない
	h := s.user()
	addr := s.must("POST", "/api/addresses", h, map[string]any{"label": "自宅", "area_code": 1, "line": "アルカ市居住区1-4-2"}, 201)
	s.must("PUT", "/api/cart", h, map[string]any{"store_id": s.storeID("residential-main"), "fulfillment": "delivery"}, 200)
	type reply struct {
		code int
		body string
	}
	done := make(chan reply, 1)
	withTx(func(tx *tx) {
		tx.exec("DELETE FROM addresses WHERE id = $1", int(addr["id"].(float64)))
		go func() {
			code, b, _ := s.do("PUT", "/api/cart", h, map[string]any{"store_id": s.storeID("residential-main"), "fulfillment": "delivery", "address_id": addr["id"]})
			done <- reply{code, string(b)}
		}()
		for i := 0; ; i++ { // 選ぶ側が、住所の行ロックを待つまで待ってから、削除を commit する
			if tx.one("SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'").i("n") > 0 {
				break
			}
			if i > 500 {
				t.Fatal("選ぶ側が、ロックを待つはず")
			}
			time.Sleep(10 * time.Millisecond)
		}
	})
	if r := <-done; r.code != 404 || !strings.Contains(r.body, `"code":"address_not_found"`) {
		t.Errorf("%d %s", r.code, r.body)
	}
}

// ---- ログインの制限・掃除・worker ----

func TestStaffLoginIsLimitedPerEmailAndResetsOnSuccess(t *testing.T) {
	s := newShop(t)
	email := "staff-residential-dome@oasis-cafe.example"
	for i := 0; i < loginMaxFailures; i++ {
		if code, _, _ := s.do("POST", "/api/staff/login", nil, map[string]any{"email": email, "password": "wrong"}); code != 401 {
			t.Fatalf("失敗 %d: %d", i, code)
		}
	}
	if code, b, _ := s.do("POST", "/api/staff/login", nil, map[string]any{"email": email, "password": goldenStaffPass}); code != 429 || !strings.Contains(string(b), "too_many_attempts") {
		t.Fatalf("上限のあとは 429（正しいパスワードでも）: %d %s", code, b)
	}
	// 別のメールには及ばない。成功すれば、そのメールの試行は消える
	other := "staff-residential-market@oasis-cafe.example"
	s.do("POST", "/api/staff/login", nil, map[string]any{"email": other, "password": "wrong"})
	s.must("POST", "/api/staff/login", nil, map[string]any{"email": other, "password": goldenStaffPass}, 200)
	if n := inTx(func(tx *tx) int {
		return tx.one("SELECT count(*) AS n FROM staff_login_attempts WHERE email_hash = $1", emailHash(other)).i("n")
	}); n != 0 {
		t.Errorf("成功のあと、試行が %d 件残っている", n)
	}
	// 窓（15 分）が過ぎれば、また試せる
	at := time.Now().Add(16 * time.Minute)
	freezeClock(&at)
	s.must("POST", "/api/staff/login", nil, map[string]any{"email": email, "password": goldenStaffPass}, 200)
}

func TestSweepRemovesOldRowsOnly(t *testing.T) {
	s := newShop(t)
	h1, h2 := s.user(), s.user()
	v := s.variant("americano", "M", "hot")
	old := s.proposal(h1, "residential-main", [][2]int{{v, 1}})
	fresh := s.proposal(h2, "residential-main", [][2]int{{v, 1}})
	withTx(func(tx *tx) {
		tx.exec("UPDATE checkout_proposals SET expires_at = $1 WHERE id = $2", utcNow().Add(-48*time.Hour), old["id"].(string))
		tx.exec("INSERT INTO staff_login_attempts (email_hash, at) VALUES ($1, $2)", strings.Repeat("ab", 32), utcNow().Add(-48*time.Hour))
	})
	if sweepRun() < 2 {
		t.Fatal("掃除が足りない")
	}
	exists := func(id string) bool {
		return inTx(func(tx *tx) bool { return tx.one("SELECT 1 FROM checkout_proposals WHERE id = $1", id) != nil })
	}
	if exists(old["id"].(string)) || !exists(fresh["id"].(string)) {
		t.Error("古い提案だけが消えるはず")
	}
}

func TestExpireStaleReleasesEachOrderInItsOwnTransaction(t *testing.T) {
	s := newShop(t)
	v := s.variant("americano", "M", "hot")
	var ids []string
	for i := 0; i < 3; i++ {
		o := s.order(s.user(), "rock-plaza", [][2]int{{v, 1}})
		ids = append(ids, o["public_id"].(string))
	}
	withTx(func(tx *tx) {
		tx.exec("UPDATE stock_reservations SET expires_at = $1 WHERE order_id IN (SELECT id FROM orders WHERE public_id = ANY($2))", utcNow().Add(-time.Minute), ids)
	})
	if expireStale() < 3 {
		t.Fatal("3 件戻るはず")
	}
	if inTx(func(tx *tx) int { return len(reconcileStock(tx)) }) != 0 {
		t.Error("台帳と残高が合わない")
	}
}

func TestWorkerRunOnceRestoresExpiredAndSweeps(t *testing.T) {
	s := newShop(t)
	o := s.order(s.user(), "rock-plaza", [][2]int{{s.variant("americano", "M", "hot"), 1}})
	withTx(func(tx *tx) {
		tx.exec("UPDATE stock_reservations SET expires_at = $1 WHERE order_id = (SELECT id FROM orders WHERE public_id = $2)", utcNow().Add(-time.Minute), o["public_id"].(string))
	})
	if workerRunOnce() < 1 {
		t.Fatal("期限切れの注文を戻すはず")
	}
	st := inTx(func(tx *tx) string {
		return tx.one("SELECT status FROM orders WHERE public_id = $1", o["public_id"].(string)).s("status")
	})
	if st != "cancelled" {
		t.Errorf("status=%s", st)
	}
}

func TestAnalyticsBuildIsIdempotentAndRekeyIsRequired(t *testing.T) {
	newTestDB(t)
	asOwner(t)
	freezeClock(&goldenNow)
	today := dateOf(goldenNow.Add(9 * time.Hour))
	key := []byte("unit-test-pseudonym-key-0123456789")
	snapshot := func() string {
		return inTx(func(tx *tx) string {
			a := tx.one("SELECT count(*) AS n, COALESCE(sum(sales_lumi), 0) AS s FROM analytics.daily_store_summary")
			b := tx.one("SELECT count(*) AS n FROM analytics.customer_rfm")
			return fmt.Sprintf("%d/%d/%d", a.i("n"), a.i64("s"), b.i("n"))
		})
	}
	// 鍵は seed のときの開発用の鍵。別の鍵では、止まる（--rekey で作り直す）
	before := snapshot()
	withTx(func(tx *tx) {
		analyticsBuild(tx, today, devPseudonymKeyBytes(), 9, goldenNow, nil, nil, false)
	})
	if snapshot() != before {
		t.Errorf("同じ入力で、作り直しても同じ: %s → %s", before, snapshot())
	}
	func() {
		defer func() {
			if _, ok := recover().(keyChanged); !ok {
				t.Error("鍵が違うのに、止まらなかった")
			}
		}()
		withTx(func(tx *tx) { analyticsBuild(tx, today, key, 9, goldenNow, nil, nil, false) })
	}()
	withTx(func(tx *tx) { analyticsBuild(tx, today, key, 9, goldenNow, nil, nil, true) }) // --rekey は通る
}

func devPseudonymKeyBytes() []byte { return []byte(devPseudonymKey) }

// ---- 確定の許可証（行ごとの価格の照合）----

// placeAfterPriceChange は 2 行のカートで許可証を作り、確定の前にメニューの価格を変えて、確定の結果を返す。
func placeAfterPriceChange(t *testing.T, change func(tx *tx, a, b int)) (int, string, int) {
	t.Helper()
	s := newShop(t)
	h := s.user()
	a, b := s.variant("americano", "M", "hot"), s.variant("gateau-chocolat", "-", "-")
	p := s.proposal(h, "residential-main", [][2]int{{a, 1}, {b, 1}})
	withTx(func(tx *tx) { change(tx, a, b) })
	code, body := s.place(h, p["id"].(string))
	d, _ := body["detail"].(map[string]any)
	reason, _ := d["code"].(string)
	var orders []any
	s.getJSON("/api/orders", h, &orders)
	return code, reason, len(orders)
}

func TestProposalIsStaleWhenLinePricesChangeButTheTotalDoesNot(t *testing.T) {
	code, reason, orders := placeAfterPriceChange(t, func(tx *tx, a, b int) {
		tx.exec("UPDATE menu_variants SET price_lumi = price_lumi + 50 WHERE id = $1", a)
		tx.exec("UPDATE menu_variants SET price_lumi = price_lumi - 50 WHERE id = $1", b)
	})
	if code != 409 || reason != "proposal_stale" || orders != 0 {
		t.Errorf("合計が同じでも、行の価格が変わったら確定しない: %d %s 注文 %d 件", code, reason, orders)
	}
}

func TestProposalWithUnchangedPricesIsStillAccepted(t *testing.T) {
	if code, reason, orders := placeAfterPriceChange(t, func(*tx, int, int) {}); code != 201 || orders != 1 {
		t.Errorf("価格が同じなら確定できる: %d %s 注文 %d 件", code, reason, orders)
	}
}

// 行の控えが無い許可証（この検査を足す前に作られたもの）は、確かめられないので、作り直してもらう。
func TestProposalWithoutLineSnapshotIsStale(t *testing.T) {
	code, reason, _ := placeAfterPriceChange(t, func(tx *tx, _, _ int) { tx.exec("UPDATE checkout_proposals SET lines = NULL") })
	if code != 409 || reason != "proposal_stale" {
		t.Errorf("%d %s", code, reason)
	}
}

// ---- 接続元（IP）ごと・全体のログインの制限 ----

// loginFrom は、接続元（X-Forwarded-For の最後の値。TRUSTED_PROXY_HOPS=1）を決めてログインし、応答の状態を返す。
func (s *testShop) loginFrom(ip, email, password string) int {
	code, _, _ := s.do("POST", "/api/staff/login", map[string]string{"X-Forwarded-For": ip}, map[string]any{"email": email, "password": password})
	return code
}

// addLoginFailures は、別々の email の失敗を n 件、直接入れる（argon2 を n 回計算しないため）。
func addLoginFailures(n int, at time.Time, ip func(i int) string) {
	withTx(func(tx *tx) {
		for i := 0; i < n; i++ {
			tx.exec("INSERT INTO staff_login_attempts (email_hash, ip_hash, at) VALUES ($1, $2, $3)", emailHash(fmt.Sprintf("nobody-%d@oasis-cafe.example", i)), ipHash(ip(i)), at)
		}
	})
}

const okStaffEmail = "staff-residential-main@oasis-cafe.example"

func TestStaffLoginIsLimitedPerIP(t *testing.T) {
	s := newShop(t)
	t.Setenv("TRUSTED_PROXY_HOPS", "1")
	addLoginFailures(loginMaxPerIP-1, utcNow(), func(int) string { return "203.0.113.7" })
	if code := s.loginFrom("203.0.113.7", "nobody@oasis-cafe.example", "wrong"); code != 401 {
		t.Fatalf("上限ちょうどまでは 401: %d", code)
	}
	if code := s.loginFrom("203.0.113.7", okStaffEmail, goldenStaffPass); code != 429 {
		t.Errorf("email を変えても、同じ IP は 429: %d", code)
	}
	if code := s.loginFrom("198.51.100.1, 203.0.113.7", okStaffEmail, goldenStaffPass); code != 429 {
		t.Errorf("左に別の IP を書き足しても、信頼する段の値で数える: %d", code)
	}
	if code := s.loginFrom("203.0.113.8", okStaffEmail, goldenStaffPass); code != 200 {
		t.Errorf("別の IP には及ばない: %d", code)
	}
	at := time.Now().Add(16 * time.Minute)
	freezeClock(&at)
	if code := s.loginFrom("203.0.113.7", okStaffEmail, goldenStaffPass); code != 200 {
		t.Errorf("窓が過ぎれば、また試せる: %d", code)
	}
}

func TestStaffLoginIsLimitedInTotal(t *testing.T) {
	s := newShop(t)
	t.Setenv("TRUSTED_PROXY_HOPS", "1")
	addLoginFailures(loginMaxTotal, utcNow(), func(i int) string { return fmt.Sprintf("203.0.%d.%d", i/250, i%250) })
	if code := s.loginFrom("198.51.100.1", okStaffEmail, goldenStaffPass); code != 429 {
		t.Errorf("email も IP も違っても、全体の上限で 429: %d", code)
	}
	at := time.Now().Add(16 * time.Minute)
	freezeClock(&at)
	if code := s.loginFrom("198.51.100.1", okStaffEmail, goldenStaffPass); code != 200 {
		t.Errorf("窓が過ぎれば、また試せる: %d", code)
	}
}

func TestClientIPUsesOnlyTheTrustedHop(t *testing.T) {
	for _, c := range []struct{ hops, remote, xff, want string }{
		{"0", "192.0.2.1:1234", "203.0.113.7", "192.0.2.1"},                           // 既定: ヘッダーは見ない
		{"1", "192.0.2.1:1234", "203.0.113.7", "203.0.113.7"},                         // 直前の 1 段が書いた値
		{"1", "192.0.2.1:1234", "1.1.1.1, 203.0.113.7", "203.0.113.7"},                // 左の値は、だれでも書ける
		{"2", "192.0.2.1:1234", "1.1.1.1, 203.0.113.7, 10.0.0.2", "203.0.113.7"},      // 2 段
		{"2", "192.0.2.1:1234", "203.0.113.7", "192.0.2.1"},                           // 段が足りない
		{"1", "192.0.2.1:1234", "", "192.0.2.1"},                                      // ヘッダーが無い
		{"1", "192.0.2.1:1234", "unknown", "192.0.2.1"},                               // IP でない
		{"1", "192.0.2.1:1234", "203.0.113.7:5555", "203.0.113.7"},                    // ポートつき
		{"1", "192.0.2.1:1234", "::ffff:203.0.113.7", "203.0.113.7"},                  // IPv4 を写した IPv6
		{"1", "192.0.2.1:1234", "2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::"}, // IPv6 は /64 まで（1 人が下位を変え放題のため）
		{"0", "[2001:db8:1:2::5]:1234", "", "2001:db8:1:2::"},
		{"0", "", "", ""},
	} {
		t.Setenv("TRUSTED_PROXY_HOPS", c.hops)
		r := httptest.NewRequest("POST", "/api/staff/login", nil)
		r.RemoteAddr = c.remote
		if c.xff != "" {
			r.Header.Set("X-Forwarded-For", c.xff)
		}
		if got := clientIP(r); got != c.want {
			t.Errorf("hops=%s remote=%q xff=%q: %q（%q のはず）", c.hops, c.remote, c.xff, got, c.want)
		}
	}
}
