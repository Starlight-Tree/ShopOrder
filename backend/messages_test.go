package main

// 注文ごとの連絡: 見られる人・送れるとき・文字数・やり直し・件数の上限・保存期間と、個人情報が応答とログに出ないこと。

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	customerThread = "/api/orders/"
	storeThread    = "/api/staff/orders/"
	courierThread  = "/api/courier/deliveries/"
)

func (c *contactShop) post(path string, h map[string]string, id, clientID string, body any) (int, string) {
	code, b, _ := c.do("POST", path+id+"/messages", h, map[string]any{"client_id": clientID, "body": body})
	return code, string(b)
}

func (c *contactShop) send(path string, h map[string]string, id, body string) messageOut {
	c.t.Helper()
	code, b := c.post(path, h, id, newUUIDv4(), body)
	var out messageOut
	if err := json.Unmarshal([]byte(b), &out); code != 201 || err != nil {
		c.t.Fatalf("連絡を送れない: %d %s", code, b)
	}
	return out
}

func (c *contactShop) thread(path string, h map[string]string, id string) string {
	c.t.Helper()
	code, b, _ := c.do("GET", path+id+"/messages", h, nil)
	if code != 200 {
		c.t.Fatalf("連絡を読めない: %d %s", code, b)
	}
	return string(b)
}

// bodies は、見えている連絡の本文（出た順）。
func (c *contactShop) bodies(path string, h map[string]string, id string) string {
	c.t.Helper()
	var out struct {
		Items []struct{ Type, Body string }
	}
	if err := json.Unmarshal([]byte(c.thread(path, h, id)), &out); err != nil {
		c.t.Fatal(err)
	}
	var found []string
	for _, it := range out.Items {
		if it.Type == "message" {
			found = append(found, it.Body)
		}
	}
	return strings.Join(found, "/")
}

func (c *contactShop) countMessages() int {
	return inTx(func(tx *tx) int { return tx.one("SELECT count(*) AS n FROM order_messages").i("n") })
}

func TestThreadMergesEventsAndMessagesInOrder(t *testing.T) {
	c := newContactShop(t)
	withTx(func(tx *tx) {
		tx.exec("INSERT INTO users (auth_user_id, display_name, email) VALUES ($1, '秘密の氏名', 'himitsu@example.com')", "dev:"+c.customer["X-Dev-User"])
	})
	id := c.delivery()
	c.tick(time.Minute)
	c.send(customerThread, c.customer, id, "同じ時刻の連絡") // 受付と同じ時刻なら、状態が先
	c.transition(id, "accept", "start", "ready")
	c.assign(id, c.courierID)
	c.tick(time.Minute)
	c.send(courierThread, c.courier, id, "前の担当です")
	c.tick(time.Minute)
	c.assign(id, c.reliefID)
	c.tick(time.Minute)
	c.send(storeThread, c.staff, id, "はい、承りました")
	c.tick(time.Minute)
	c.send(courierThread, c.relief, id, "いま向かいます")
	c.tick(time.Minute)

	at := func(minutes int) string { return isoTime(goldenNow.Add(time.Duration(minutes) * time.Minute)) }
	ids := inTx(func(tx *tx) []row { return tx.all("SELECT id FROM order_messages ORDER BY id") })
	event := func(status string, minutes int) string {
		return fmt.Sprintf(`{"type":"event","status":%q,"at":%q}`, status, at(minutes))
	}
	want := func(side string) string {
		msg := func(i int, from, name, body string, mine bool, minutes int) string {
			return fmt.Sprintf(`{"type":"message","id":%d,"from":%q,"mine":%v,"name":%s,"body":%q,"at":%q}`, ids[i].i("id"), from, mine, name, body, at(minutes))
		}
		return `{"items":[` + strings.Join([]string{
			event("placed", 0), event("paid", 0), event("accepted", 1), event("preparing", 1), event("ready", 1), event("assigned", 1),
			msg(0, "customer", "null", "同じ時刻の連絡", side == "customer", 1),
			msg(1, "courier", `"ラシード"`, "前の担当です", false, 2), // 今の担当（ナディア）が見ても、自分のではない
			event("assigned", 3),
			msg(2, "store", `"居住区本店"`, "はい、承りました", side == "store", 4),
			msg(3, "courier", `"ナディア"`, "いま向かいます", side == "courier", 5),
		}, ",") + `],"can_send":true,"blocked":null,"visible_until":null,"max_length":200}`
	}
	for side, v := range map[string]struct {
		path string
		h    map[string]string
	}{"customer": {customerThread, c.customer}, "store": {storeThread, c.staff}, "courier": {courierThread, c.relief}} {
		got := c.thread(v.path, v.h, id)
		if got != want(side) {
			t.Errorf("%s:\n  応答 %s\n  約束 %s", side, got, want(side))
		}
		for _, secret := range []string{"秘密の氏名", "himitsu", "番地", "のスタッフ", "courier:", "reason", "staff_id", "user_id"} {
			if strings.Contains(got, secret) {
				t.Errorf("%s に %s が出ている", side, secret)
			}
		}
	}

	// 届いたあと: 宅配の completed は出さず、送れなくなり、いつまで見られるかが出る
	c.arrive(id, 3)
	done := c.thread(customerThread, c.customer, id)
	tail := event("delivered", 6) + `],"can_send":false,"blocked":"closed","visible_until":"` + isoTime(c.now.Add(30*24*time.Hour)) + `","max_length":200}`
	if !strings.HasSuffix(done, tail) || strings.Contains(done, `"completed"`) {
		t.Errorf("届いたあと: %s", done)
	}
	// 店頭の注文では、completed を出す
	shop := c.pickup()
	c.transition(shop, "accept", "start", "ready", "complete")
	if got := c.thread(customerThread, c.customer, shop); !strings.Contains(got, `"status":"completed"`) {
		t.Errorf("店頭の受け渡し: %s", got)
	}
}

func TestOnlyThePeopleOnTheOrderCanUseTheThread(t *testing.T) {
	c := newContactShop(t)
	stranger, otherStore, manager := c.user(), c.login("staff-rock-plaza"), c.login("manager")
	id := c.delivery()
	c.transition(id, "accept", "start", "ready")
	c.assign(id, c.courierID)
	c.send(courierThread, c.courier, id, "最初の担当です")
	// denied は、読む・送るが status で断られ、何も増えないこと
	denied := func(who, path string, h map[string]string, status int) {
		t.Helper()
		before := c.countMessages()
		if code, b, _ := c.do("GET", path+id+"/messages", h, nil); code != status || strings.Contains(string(b), "担当") {
			t.Errorf("%s が読む: %d %s", who, code, b)
		}
		if code, b := c.post(path, h, id, newUUIDv4(), "こんにちは"); code != status {
			t.Errorf("%s が送る: %d %s", who, code, b)
		}
		if n := c.countMessages(); n != before {
			t.Errorf("%s: 連絡が増えた", who)
		}
	}
	denied("ほかの顧客", customerThread, stranger, 404)
	denied("他店のスタッフ", storeThread, otherStore, 404)
	denied("担当でない配達員", courierThread, c.relief, 404)
	denied("店の経路に配達員", storeThread, c.courier, 403)
	denied("配達員の経路に店のスタッフ", courierThread, c.staff, 403)
	denied("配達員の経路に店長", courierThread, manager, 403)
	denied("店の経路に顧客", storeThread, c.customer, 401)
	for who, tc := range map[string]struct {
		h      map[string]string
		status int
	}{"他店のスタッフ": {otherStore, 404}, "配達員": {c.courier, 403}, "顧客": {c.customer, 401}, "その店": {c.staff, 200}, "全店の店長": {manager, 200}} {
		if code, b, _ := c.do("POST", storeThread+id+"/messages/assist", tc.h, nil); code != tc.status {
			t.Errorf("%s の assist: %d %s", who, code, b)
		}
	}
	if got := c.send(storeThread, manager, id, "店長からです"); got.From != "store" || *got.Name != "居住区本店" || !got.Mine {
		t.Errorf("全店の店長は、店として書く: %+v", got)
	}

	// 担当を外れたら、すぐに見られない。新しい担当は、読めて送れる
	c.assign(id, c.reliefID)
	denied("担当を外れた配達員", courierThread, c.courier, 404)
	unread := c.inbox(courierInbox, c.relief).Unread
	c.must("POST", courierInbox+"/read", c.courier, map[string]any{"up_to_id": 1 << 40, "public_id": id}, 200)
	if n := c.inbox(courierInbox, c.relief).Unread; n != unread || n == 0 { // 担当を外れた配達員が既読にしても、新しい担当の未読は変わらない
		t.Errorf("新しい担当の未読が %d → %d", unread, n)
	}
	c.send(courierThread, c.relief, id, "代わりました")
	c.ride(c.relief, id, "pickup", nil)
	c.ride(c.relief, id, "depart", nil)
	c.send(courierThread, c.relief, id, "配達中です")
	c.arrive(id, 1)
	denied("届け終わった配達員", courierThread, c.relief, 404)

	// 届かなかった注文も、担当中ではない
	id = c.delivery()
	c.transition(id, "accept", "start", "ready")
	c.assign(id, c.courierID)
	c.ride(c.courier, id, "pickup", nil)
	c.ride(c.courier, id, "depart", nil)
	c.ride(c.courier, id, "fail", map[string]any{"reason": "absent"})
	denied("届けられなかった配達員", courierThread, c.courier, 404)
	if n := c.inbox(courierInbox, c.courier).Unread; n == 0 {
		t.Fatal("前提: 配達員に未読がある")
	}
	c.send(customerThread, c.customer, id, "もう一度お願いします")
	if k := c.kinds(courierInbox, c.courier, id); k != "assigned" {
		t.Errorf("担当でなくなった配達員に、連絡のお知らせが届いた: %s", k)
	}
	if code, _, _ := c.do("GET", customerThread+"ZZZZZZZZ/messages", c.customer, nil); code != 404 {
		t.Errorf("無い注文: %d", code)
	}
}

func TestMessagesNotifyEveryoneElseOnTheOrder(t *testing.T) {
	c := newContactShop(t)
	id := c.delivery()
	c.send(customerThread, c.customer, id, "配達員はまだいません")
	c.transition(id, "accept", "start", "ready")
	c.assign(id, c.courierID)
	c.send(customerThread, c.customer, id, "お客さまから")
	c.send(storeThread, c.staff, id, "店から")
	c.send(courierThread, c.courier, id, "配達員から")
	only := func(kinds string) string {
		var out []string
		for _, k := range strings.Fields(kinds) {
			if strings.HasPrefix(k, "message_") {
				out = append(out, k)
			}
		}
		return strings.Join(out, " ")
	}
	for who, tc := range map[string]struct {
		path string
		h    map[string]string
		want string
	}{"顧客": {customerInbox, c.customer, "message_store message_courier"}, "店": {storeInbox, c.staff, "message_customer message_customer message_courier"}, "配達員": {courierInbox, c.courier, "message_customer message_store"}} {
		if got := only(c.kinds(tc.path, tc.h, id)); got != tc.want {
			t.Errorf("%s: %q（%q のはず）", who, got, tc.want)
		}
		if got := c.inbox(tc.path, tc.h).UnreadMessages; len(got) != 1 || got[0] != (unreadMessagesOut{id, len(strings.Fields(tc.want))}) {
			t.Errorf("%s の連絡の未読: %v", who, got)
		}
	}
}

func TestMessageBodyLimits(t *testing.T) {
	c := newContactShop(t)
	id := c.pickup()
	c.tick(time.Minute)
	for _, tc := range []struct{ name, body, stored string }{
		{"200 文字ちょうど", strings.Repeat("あ", 200), strings.Repeat("あ", 200)},
		{"絵文字 200 文字", strings.Repeat("😀", 200), strings.Repeat("😀", 200)},
		{"前後の空白は数えない", " 　\n" + strings.Repeat("い", 200) + "\n\t ", strings.Repeat("い", 200)},
		{"改行", "1 行目\n2 行目", "1 行目\n2 行目"},
		{"フォームの改行（CRLF）は 1 文字", strings.Repeat("a", 198) + "\r\nb", strings.Repeat("a", 198) + "\nb"},
		{"HTML も、そのままの文字", "<b>&amp;</b>", "<b>&amp;</b>"},
	} {
		if got := c.send(customerThread, c.customer, id, tc.body); got.Body != tc.stored {
			t.Errorf("%s: %q", tc.name, got.Body)
		}
	}
	before := c.countMessages()
	for name, body := range map[string]any{
		"201 文字": strings.Repeat("あ", 201), "絵文字 201 文字": strings.Repeat("😀", 201), "空": "", "空白だけ": "  　 ", "改行だけ": "\n\r\n",
		"NUL": "a\x00b", "タブ": "a\tb", "CR だけ": "a\rb", "ESC": "a\x1bb", "DEL": "a\x7fb", "C1": "a\u0085b", "文字列でない": 5, "null": nil,
	} {
		code, b := c.post(customerThread, c.customer, id, newUUIDv4(), body)
		if code != 422 || strings.Contains(b, "ああ") {
			t.Errorf("%s: %d %.200s", name, code, b)
		}
	}
	for name, raw := range map[string]string{ // 送る ID が無い・UUID でない・知らない項目・単独のサロゲート
		"client_id が無い": `{"body":"a"}`, "UUID でない": `{"client_id":"x","body":"a"}`, "知らない項目": `{"client_id":"` + newUUIDv4() + `","body":"a","from":"store"}`,
		"単独のサロゲート": `{"client_id":"` + newUUIDv4() + `","body":"\ud800"}`,
	} {
		req := httptest.NewRequest("POST", customerThread+id+"/messages", strings.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Dev-User", c.customer["X-Dev-User"])
		rec := httptest.NewRecorder()
		c.srv.ServeHTTP(rec, req)
		if rec.Code != 422 {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body)
		}
	}
	if n := c.countMessages(); n != before {
		t.Errorf("断ったのに、%d 件増えた", n-before)
	}
}

func TestResendingTheSameMessageDoesNotDuplicateIt(t *testing.T) {
	c := newContactShop(t)
	id := c.pickup()
	key := newUUIDv4()
	first, a := c.post(customerThread, c.customer, id, key, "1 回だけ")
	again, b := c.post(customerThread, c.customer, id, strings.ToUpper(key), "1 回だけ")
	if first != 201 || again != 200 || a != b || c.countMessages() != 1 {
		t.Fatalf("やり直し: %d %d・%d 件\n%s\n%s", first, again, c.countMessages(), a, b)
	}
	if n := len(c.inbox(storeInbox, c.staff).Items); n != 1 {
		t.Errorf("お知らせ %d 件", n)
	}
	if code, _ := c.post(storeThread, c.staff, id, key, "店の 1 通"); code != 201 { // 同じ ID でも、書いた側が違えば別の 1 通
		t.Errorf("店の送信: %d", code)
	}
	// 同時に届いたやり直しも、1 件
	key = newUUIDv4()
	codes := make([]int, 6)
	var wg sync.WaitGroup
	for i := range codes {
		wg.Add(1)
		go func() { defer wg.Done(); codes[i], _ = c.post(customerThread, c.customer, id, key, "同時") }()
	}
	wg.Wait()
	created := 0
	for _, code := range codes {
		if code == 201 {
			created++
		} else if code != 200 {
			t.Errorf("同時のやり直し: %d", code)
		}
	}
	if created != 1 || c.countMessages() != 3 {
		t.Errorf("同時のやり直しで %d 件できた（全部で %d 件）", created, c.countMessages())
	}
	// 終わった注文でも、前に送れた 1 件のやり直しは、その 1 件を返す
	c.transition(id, "accept", "cancel")
	if code, _ := c.post(customerThread, c.customer, id, key, "同時"); code != 200 {
		t.Errorf("終わったあとのやり直し: %d", code)
	}
}

func TestMessagesAreLimitedTo10PerMinutePerSide(t *testing.T) {
	c := newContactShop(t)
	id, other := c.pickup(), c.pickup()
	key := ""
	for i := 0; i < contactMaxPerMinute; i++ {
		key = newUUIDv4()
		if code, b := c.post(customerThread, c.customer, id, key, "連絡"); code != 201 {
			t.Fatalf("%d 件目: %d %s", i+1, code, b)
		}
	}
	if code, b := c.post(customerThread, c.customer, id, newUUIDv4(), "連絡"); code != 429 || !strings.Contains(b, `"code":"too_many_messages"`) {
		t.Errorf("11 件目: %d %s", code, b)
	}
	if code, _ := c.post(customerThread, c.customer, id, key, "連絡"); code != 200 {
		t.Errorf("やり直しは、上限に数えない: %d", code)
	}
	c.send(storeThread, c.staff, id, "店は、別に数える")
	c.send(customerThread, c.customer, other, "別の注文は、別に数える")
	c.tick(time.Minute)
	c.send(customerThread, c.customer, id, "1 分たてば送れる")
}

func TestMessagesCannotBeSentBeforePaymentOrAfterTheOrderIsClosed(t *testing.T) {
	c := newContactShop(t)
	unpaid := c.order(c.customer, contactStore, [][2]int{{c.variant("cafe-latte", "M", "hot"), 1}})["public_id"].(string)
	cancelled, completed := c.pickup(), c.pickup()
	c.transition(cancelled, "cancel")
	c.transition(completed, "accept", "start", "ready", "complete")
	for id, blocked := range map[string]string{unpaid: "unpaid", cancelled: "closed", completed: "closed"} {
		for path, h := range map[string]map[string]string{customerThread: c.customer, storeThread: c.staff} {
			if code, b := c.post(path, h, id, newUUIDv4(), "送れますか"); code != 409 || !strings.Contains(b, `"code":"thread_closed"`) {
				t.Errorf("%s: %d %s", blocked, code, b)
			}
			if got := c.thread(path, h, id); !strings.Contains(got, `"can_send":false,"blocked":"`+blocked+`"`) || strings.Contains(got, `"visible_until":null`) != (blocked == "unpaid") {
				t.Errorf("%s: %s", blocked, got)
			}
		}
	}
	if n := c.countMessages(); n != 0 {
		t.Errorf("連絡が %d 件できた", n)
	}
}

func TestMessagesDisappearAfterTheRetentionPeriod(t *testing.T) {
	c := newContactShop(t)
	const day = 24 * time.Hour
	closed, open, quiet := c.pickup(), c.pickup(), c.pickup()
	for _, id := range []string{closed, open, quiet} {
		c.send(customerThread, c.customer, id, "最初の連絡")
	}
	c.tick(5 * day)
	c.staff = c.login("staff-" + contactStore)
	c.transition(closed, "accept", "start", "ready", "complete") // 終わった時刻から数える（連絡からではない）
	c.tick(20 * day)
	c.send(customerThread, c.customer, open, "あとの連絡") // 終わっていない注文は、最後の連絡から数える
	c.tick(10*day - time.Second)
	if n := purgeExpiredMessages(purgeBatch); n != 1 || c.countMessages() != 3 { // 消えるのは、最後の連絡から 30 日たった quiet だけ
		t.Fatalf("%d 件消えて、残り %d", n, c.countMessages())
	}
	if c.bodies(customerThread, c.customer, quiet) != "" || c.bodies(customerThread, c.customer, closed) != "最初の連絡" {
		t.Fatal("終わって 30 日になる前に消えた")
	}
	c.tick(time.Second) // 終わって、ちょうど 30 日
	c.staff = c.login("staff-" + contactStore)
	if got := c.bodies(customerThread, c.customer, closed) + c.bodies(storeThread, c.staff, closed); got != "" {
		t.Errorf("期限を過ぎた連絡が、消える前に見える: %s", got)
	}
	if got := c.bodies(customerThread, c.customer, open); got != "最初の連絡/あとの連絡" {
		t.Errorf("終わっていない注文の連絡: %s", got)
	}
	if got := c.must("POST", storeThread+closed+"/messages/assist", c.staff, nil, 200); len(got["summary"].([]any)) != 0 {
		t.Errorf("期限を過ぎた連絡から、要約を作った: %v", got)
	}
	// 終わっていない注文で、古い連絡が隠れたあとに 1 件送っても、古い方は戻らない
	c.tick(30 * day)
	if got := c.bodies(customerThread, c.customer, open); got != "" {
		t.Errorf("最後の連絡から 30 日: %s", got)
	}
	c.send(customerThread, c.customer, open, "久しぶりの連絡")
	if got := c.bodies(customerThread, c.customer, open); got != "久しぶりの連絡" {
		t.Errorf("隠れていた連絡が戻った: %s", got)
	}
	workerRunOnce()
	if n := c.countMessages(); n != 1 {
		t.Errorf("巡回のあと、連絡が %d 件（1 件のはず）", n)
	}

	for _, bad := range []string{"0", "366", "", "thirty"} {
		t.Setenv("CONTACT_RETENTION_DAYS", bad)
		if err := checkStartup(); err == nil {
			t.Errorf("CONTACT_RETENTION_DAYS=%q で、起動が止まらない", bad)
		}
	}
	t.Setenv("CONTACT_RETENTION_DAYS", "1")
	c.tick(day)
	if got := c.bodies(customerThread, c.customer, open); got != "" {
		t.Errorf("1 日にしたのに見える: %s", got)
	}
}

// 1 回の巡回で消すのは、決めた数の注文まで。残りは次の巡回で消える。
func TestPurgingMessagesIsDoneInBatches(t *testing.T) {
	c := newContactShop(t)
	for i := 0; i < 3; i++ {
		id := c.pickup()
		c.send(customerThread, c.customer, id, "a")
		c.send(customerThread, c.customer, id, "b")
		c.transition(id, "cancel")
	}
	c.tick(30 * 24 * time.Hour)
	for i, want := range []int{4, 2, 0} {
		if n := purgeExpiredMessages(1); n != 2 || c.countMessages() != want {
			t.Errorf("%d 回目: %d 件消えて、残り %d", i+1, n, c.countMessages())
		}
	}
}

func TestSeedResetWorksAfterMessagesWereSent(t *testing.T) {
	c := newContactShop(t)
	id := c.pickup()
	c.send(customerThread, c.customer, id, "連絡")
	c.transition(id, "accept")
	asOwner(t)
	if _, err := seedDemo(seedOptions{reset: true}); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"order_messages", "notifications"} {
		if n := inTx(func(tx *tx) int { return tx.one("SELECT count(*) AS n FROM " + table).i("n") }); n != 0 {
			t.Errorf("%s に %d 行残った", table, n)
		}
	}
}

func TestMessageBodiesNeverReachTheLogOrErrors(t *testing.T) {
	c := newContactShop(t)
	logs := captureLog(t)
	c.srv = newServer(logf)
	const secret = "ひみつの連絡"
	id := c.pickup()
	c.send(customerThread, c.customer, id, secret)
	c.must("POST", storeThread+id+"/messages/assist", c.staff, nil, 200)
	var replies []string
	for _, body := range []string{secret + strings.Repeat("あ", 200), secret + "\x00"} { // 断る文
		_, b := c.post(customerThread, c.customer, id, newUUIDv4(), body)
		replies = append(replies, b)
	}
	app := dbPool
	asOwner(t)
	withTx(func(tx *tx) { // 書き込みが、本文のせいで失敗する状態
		tx.exec("ALTER TABLE order_messages ADD CONSTRAINT test_reject CHECK (body NOT LIKE '%こわれる%')")
	})
	dbPool = app
	code, b := c.post(customerThread, c.customer, id, newUUIDv4(), secret+"こわれる")
	if replies = append(replies, b); code != 500 || !strings.Contains(logs.String(), "dbError") {
		t.Errorf("前提: 想定外の失敗は 500 で、種類だけをログに残す: %d %s", code, logs)
	}
	c.transition(id, "cancel")
	_, b = c.post(customerThread, c.customer, id, newUUIDv4(), secret)
	replies = append(replies, b)
	c.tick(31 * 24 * time.Hour)
	workerRunOnce()
	if !strings.Contains(logs.String(), "保存期間を過ぎた連絡を 1 件") {
		t.Errorf("件数がログに無い: %s", logs)
	}
	for where, text := range map[string]string{"ログ": logs.String(), "エラーの応答": strings.Join(replies, "\n")} {
		if strings.Contains(text, "ひみつ") {
			t.Errorf("%sに、連絡の本文が出ている: %s", where, text)
		}
	}
}

// ---- 要約と返信案（模擬）----

func TestAssistSummarizesWhatTheStoreHasNotAnswered(t *testing.T) {
	c := newContactShop(t) // 12:00
	id := c.delivery()
	assist := func(id string) string {
		t.Helper()
		_, b, _ := c.do("POST", storeThread+id+"/messages/assist", c.staff, nil)
		return string(b)
	}
	expect := func(what, got, want string) {
		t.Helper()
		if got != want {
			t.Errorf("%s:\n  応答 %s\n  期待 %s", what, got, want)
		}
	}
	expect("連絡なし", assist(id), `{"summary":[],"draft":null,"model":"mock"}`)
	c.transition(id, "accept", "start", "ready")
	c.assign(id, c.courierID)
	c.send(storeThread, c.staff, id, "混み合っています")
	expect("店からだけ", assist(id), `{"summary":["お店から送った連絡だけです。返事はまだ届いていません"],"draft":null,"model":"mock"}`)
	c.tick(12 * time.Minute)
	c.send(customerThread, c.customer, id, "カフェラテの 1 つは、ヌルめにできますか")
	c.tick(time.Minute)
	c.send(storeThread, c.staff, id, "はい、1 つはぬるめでお作りします")
	expect("返事済み", assist(id), `{"summary":["品の作り方や、付ける物についての希望です（12:12。12:13 に返事済み）"],"draft":null,"model":"mock"}`)
	c.tick(34 * time.Minute)
	c.send(customerThread, c.customer, id, "少し早めに届けてもらえますか")
	const temperature = `"品の作り方や、付ける物についての希望です（12:12。12:13 に返事済み）"`
	expect("まだ返事をしていない", assist(id), `{"summary":["早めにしてほしいそうです（12:47。まだ返事をしていません）",`+temperature+
		`],"draft":"ご連絡ありがとうございます。いま、配達員の集荷を待っています。","model":"mock"}`)
	c.send(courierThread, c.courier, id, "入口が分かりません")
	expect("配達員から", assist(id), `{"summary":["配達員から: 受け取る場所や、受け取る人についての連絡です（12:47。まだ返事をしていません）","早めにしてほしいそうです（12:47。まだ返事をしていません）",`+temperature+
		`],"draft":"ご連絡ありがとうございます。受け取りの場所について、確認しますので、少しお待ちください。","model":"mock"}`)
	c.send(customerThread, c.customer, id, "むにゃむにゃ")
	if got := assist(id); !strings.Contains(got, "用件を読み取れませんでした") {
		t.Errorf("読み取れない連絡: %s", got)
	}
	c.transition(id, "cancel")
	if got := assist(id); !strings.Contains(got, `"draft":null`) || strings.Contains(got, `"summary":[]`) {
		t.Errorf("終わった注文では、要約だけ: %s", got)
	}
}

// 返信案は、どの用件・どの状態でも、固定の文だけ。約束・返金・時刻・暗証コードを書かず、送れる長さに収まる。
func TestAssistDraftsAreSafeInEveryState(t *testing.T) {
	drafts := map[string]bool{}
	for _, topic := range append([]contactTopic{otherTopic}, contactTopics...) {
		if topic.draft != progressDraft {
			drafts[draftThanks+topic.draft] = true
		}
	}
	for _, status := range allStatuses {
		for _, fulfillment := range []string{"pickup", "delivery"} {
			drafts[draftThanks+progressText(status, fulfillment)] = true
		}
	}
	for d := range drafts {
		if n := len([]rune(d)); n > contactMaxChars || strings.ContainsAny(d, "0123456789０１２３４５６７８９") {
			t.Errorf("長すぎるか、数字がある: %s", d)
		}
		for _, banned := range []string{"返金", "約束", "必ず", "暗証", "無料", "時に", "分に", "間に合"} {
			if strings.Contains(d, banned) {
				t.Errorf("%q がある: %s", banned, d)
			}
		}
	}
}
