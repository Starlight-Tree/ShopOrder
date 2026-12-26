package main

// アプリ内のお知らせ: だれに・いつできるか、できない場面、既読、30 日の掃除。

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// contactShop は、時計を止めた宅配をする店の場面（お客さま・店のスタッフ・配達員 2 人）。お知らせと連絡のテストが使う。
type contactShop struct {
	*testShop
	now                              time.Time
	customer, staff, courier, relief map[string]string // relief は、同じ店のもう 1 人の配達員
	courierID, reliefID              int
}

const contactStore = "residential-main"

func newContactShop(t *testing.T) *contactShop {
	t.Helper()
	c := &contactShop{testShop: newShop(t), now: goldenNow}
	freezeClock(&c.now)
	c.customer, c.staff = c.user(), c.login("staff-"+contactStore)
	c.courier, c.relief = c.login("courier-"+contactStore+"-1"), c.login("courier-"+contactStore+"-2")
	id := func(n int) int {
		return inTx(func(tx *tx) int {
			return tx.one("SELECT id FROM staff_accounts WHERE email = $1", courierEmail(contactStore, n)).i("id")
		})
	}
	c.courierID, c.reliefID = id(1), id(2)
	return c
}

func (c *contactShop) tick(d time.Duration) {
	c.now = c.now.Add(d)
	freezeClock(&c.now)
}

func (c *contactShop) pickup() string {
	c.t.Helper()
	return c.paidOrder(c.customer, contactStore, [][2]int{{c.variant("cafe-latte", "M", "hot"), 1}})["public_id"].(string)
}

// unpaidDelivery は支払い前の宅配の注文。
func (c *contactShop) unpaidDelivery() string {
	c.t.Helper()
	addr := c.must("POST", "/api/addresses", c.customer, map[string]any{"label": "自宅", "area_code": 1, "line": "秘密の番地 9-9-9"}, 201)
	var slotID any
	for _, x := range c.must("GET", fmt.Sprintf("/api/stores/%d/slots?date=2026-11-26", c.storeID(contactStore)), c.customer, nil, 200)["slots"].([]any) {
		if sl := x.(map[string]any); sl["available"] == true {
			slotID = sl["id"]
			break
		}
	}
	c.must("PUT", "/api/cart", c.customer, map[string]any{"store_id": c.storeID(contactStore), "fulfillment": "delivery", "address_id": addr["id"], "slot_id": slotID}, 200)
	c.must("PUT", fmt.Sprintf("/api/cart/items/%d", c.variant("cafe-latte", "M", "hot")), c.customer, map[string]any{"qty": 2}, 200)
	code, order := c.place(c.customer, c.must("POST", "/api/cart/checkout-proposal", c.customer, nil, 200)["id"].(string))
	if code != 201 {
		c.t.Fatalf("宅配の注文: %d %v", code, order)
	}
	return order["public_id"].(string)
}

func (c *contactShop) delivery() string {
	c.t.Helper()
	id := c.unpaidDelivery()
	c.must("POST", "/api/orders/"+id+"/pay", c.customer, nil, 200)
	return id
}

// transition は店のスタッフの操作（accept・start・ready・complete・cancel）を順に行う。
func (c *contactShop) transition(id string, actions ...string) {
	c.t.Helper()
	for _, a := range actions {
		c.must("POST", "/api/staff/orders/"+id+"/transition", c.staff, map[string]any{"action": a, "reason": "店の都合"}, 200)
	}
}

func (c *contactShop) assign(id string, courierID int) {
	c.t.Helper()
	c.must("POST", "/api/staff/orders/"+id+"/assign", c.staff, map[string]any{"courier_id": courierID}, 200)
}

// ride は配達員の操作（pickup・depart・fail）。
func (c *contactShop) ride(h map[string]string, id, action string, body any) {
	c.t.Helper()
	c.must("POST", "/api/courier/deliveries/"+id+"/"+action, h, body, 200)
}

// arrive は模擬の配達で、いまの状態から届くまで進める。
func (c *contactShop) arrive(id string, steps int) {
	c.t.Helper()
	for i := 0; i < steps; i++ {
		c.must("POST", "/api/staff/orders/"+id+"/mock-advance", c.staff, nil, 200)
	}
}

const (
	customerInbox = "/api/notifications"
	storeInbox    = "/api/staff/notifications"
	courierInbox  = "/api/courier/notifications"
)

func (c *contactShop) inbox(path string, h map[string]string) noticesOut {
	c.t.Helper()
	var out noticesOut
	if code := c.getJSON(path, h, &out); code != 200 {
		c.t.Fatalf("GET %s: %d", path, code)
	}
	return out
}

// kinds は、その注文のお知らせの種類（古い順）。
func (c *contactShop) kinds(path string, h map[string]string, id string) string {
	c.t.Helper()
	var kinds []string
	items := c.inbox(path, h).Items
	for i := len(items) - 1; i >= 0; i-- {
		if items[i].Order.PublicID == id {
			kinds = append(kinds, items[i].Kind)
		}
	}
	return strings.Join(kinds, " ")
}

func TestNotificationsReachTheRightPeople(t *testing.T) {
	c := newContactShop(t)
	for _, tc := range []struct {
		name                             string
		run                              func() string
		customer, store, courier, relief string
	}{
		{"店頭の受け渡し", func() string {
			id := c.pickup()
			c.transition(id, "accept", "start", "ready", "complete")
			return id
		}, "accepted preparing ready completed", "", "", ""},
		{"宅配: 付け替え・不在・再配達のあとに到着", func() string {
			id := c.delivery()
			c.transition(id, "accept", "start", "ready")
			c.assign(id, c.courierID)
			c.assign(id, c.courierID) // 同じ配達員を選び直しても、増えない
			c.assign(id, c.reliefID)
			c.ride(c.relief, id, "pickup", nil)
			c.ride(c.relief, id, "depart", nil)
			c.ride(c.relief, id, "fail", map[string]any{"reason": "absent"})
			c.must("POST", "/api/staff/orders/"+id+"/redeliver", c.staff, nil, 200)
			c.assign(id, c.courierID)
			c.arrive(id, 3)
			return id
		}, "accepted preparing ready picked_up delivering delivery_absent redelivery picked_up delivering delivered",
			"picked_up delivering delivery_absent picked_up delivering delivered", "assigned assigned", "assigned"},
		{"宅配: 届けられず、店が取消し", func() string {
			id := c.delivery()
			c.transition(id, "accept", "start", "ready")
			c.assign(id, c.courierID)
			c.ride(c.courier, id, "pickup", nil)
			c.ride(c.courier, id, "depart", nil)
			c.ride(c.courier, id, "fail", map[string]any{"reason": "cannot_receive"})
			c.transition(id, "cancel")
			return id
		}, "accepted preparing ready picked_up delivering delivery_failed cancelled", "picked_up delivering delivery_failed", "assigned", ""},
		{"宅配: 担当中に店が取消し", func() string {
			id := c.delivery()
			c.transition(id, "accept", "start", "ready")
			c.assign(id, c.courierID)
			c.assign(id, c.reliefID)
			c.transition(id, "cancel")
			return id
		}, "accepted preparing ready cancelled", "", "assigned", "assigned cancelled"},
		{"支払い済みを本人が取消し", func() string {
			id := c.delivery()
			c.must("POST", "/api/orders/"+id+"/cancel", c.customer, nil, 200)
			return id
		}, "", "cancelled", "", ""},
		{"支払い前を本人が取消し", func() string {
			id := c.unpaidDelivery()
			c.must("POST", "/api/orders/"+id+"/cancel", c.customer, nil, 200)
			return id
		}, "", "", "", ""},
		{"支払いの期限切れ", func() string {
			id := c.unpaidDelivery()
			c.tick(reservationTTL + time.Second)
			expireStale()
			return id
		}, "cancelled", "", "", ""},
	} {
		id := tc.run()
		for _, who := range []struct {
			name, path string
			h          map[string]string
			want       string
		}{{"顧客", customerInbox, c.customer, tc.customer}, {"店", storeInbox, c.staff, tc.store}, {"配達員", courierInbox, c.courier, tc.courier}, {"もう 1 人の配達員", courierInbox, c.relief, tc.relief}} {
			if got := c.kinds(who.path, who.h, id); got != who.want {
				t.Errorf("%s・%s:\n  お知らせ %q\n  約束     %q", tc.name, who.name, got, who.want)
			}
		}
	}
}

func TestNotificationsAreWrittenOnceAndOnlyWhenTheOperationSucceeds(t *testing.T) {
	c := newContactShop(t)
	id := c.pickup()
	count := func(table string) int {
		return inTx(func(tx *tx) int {
			return tx.one("SELECT count(*) AS n FROM "+table+" x JOIN orders o ON o.id = x.order_id WHERE o.public_id = $1", id).i("n")
		})
	}
	events := count("order_events")
	func() { // 状態を進めたあとで失敗した処理
		defer func() {
			if _, ok := recover().(*apiError); !ok {
				t.Error("前提: 途中で失敗する")
			}
		}()
		withTx(func(tx *tx) {
			moveOrder(tx, lockOrder(tx, id, nil, nil), "accepted", "staff", nil, nil, utcNow())
			fail(409, "invalid_transition")
		})
	}()
	if code, _, _ := c.do("POST", "/api/staff/orders/"+id+"/transition", c.staff, map[string]any{"action": "ready"}); code != 409 {
		t.Errorf("できない操作: %d", code)
	}
	if n := count("notifications"); n != 0 || count("order_events") != events {
		t.Errorf("取り消された処理のお知らせが %d 件残った", n)
	}
	c.transition(id, "accept")
	withTx(func(tx *tx) { // 同じ出来事を、もう一度知らせようとしても増えない
		n := tx.one("SELECT customer_id, order_id, event_id FROM notifications")
		getNotifier().notify(tx, notice{to: toCustomer(n.i("customer_id")), kind: "accepted", orderID: n.i("order_id"), eventID: n.iN("event_id"), at: utcNow()})
	})
	if n := count("notifications"); n != 1 {
		t.Errorf("同じ出来事のお知らせが %d 件", n)
	}
	for _, column := range []string{"customer_id", "store_id", "courier_id"} { // 表の一意索引でも、宛先ごとに止める
		insert := "INSERT INTO notifications (" + column + ", order_id, kind, event_id, created_at) SELECT (SELECT min(id) FROM " +
			map[string]string{"customer_id": "users", "store_id": "stores", "courier_id": "staff_accounts"}[column] + "), order_id, 'cancelled', id, at FROM order_events WHERE id = (SELECT min(id) FROM order_events)"
		if got := sqlState(insert, insert); got != "23505" {
			t.Errorf("%s: 同じ出来事の 2 件目の SQLSTATE %q", column, got)
		}
	}
}

func TestReadingNotificationsChangesOnlyTheReadersOwn(t *testing.T) {
	c := newContactShop(t)
	first, second := c.pickup(), c.delivery()
	c.transition(first, "accept", "start")
	c.transition(second, "accept")
	stranger := c.user()
	mine := c.inbox(customerInbox, c.customer)
	if mine.Unread != 3 || len(mine.Items) != 3 || mine.Items[0].Order.PublicID != second || mine.Items[0].Order.Fulfillment != "delivery" || mine.Items[0].Read ||
		mine.Items[0].At != isoTime(c.now) || mine.Items[0].Order.PickupNo == 0 || len(mine.UnreadMessages) != 0 {
		t.Fatalf("お客さまの一覧: %+v", mine)
	}
	newest := mine.Items[0].ID
	read := func(path string, h map[string]string, body map[string]any) float64 {
		t.Helper()
		return c.must("POST", path+"/read", h, body, 200)["unread"].(float64)
	}
	// ほかの人が、その番号と注文を指しても、1 件も変わらず、無い注文を指したときと答えが同じ
	for _, body := range []map[string]any{{"up_to_id": newest}, {"up_to_id": newest, "public_id": first}, {"up_to_id": newest, "public_id": "ZZZZZZZZ"}} {
		if n := read(customerInbox, stranger, body); n != 0 {
			t.Errorf("ほかの人の答え: %v", n)
		}
		if n := read(storeInbox, c.staff, body); n != 0 {
			t.Errorf("店の答え: %v", n)
		}
	}
	if n := c.inbox(customerInbox, c.customer).Unread; n != 3 {
		t.Fatalf("ほかの人の操作で、未読が %d 件になった", n)
	}
	if n := read(customerInbox, c.customer, map[string]any{"up_to_id": mine.Items[2].ID}); n != 2 { // いちばん古い 1 件まで
		t.Errorf("up_to_id まで: 残り %v", n)
	}
	if n := read(customerInbox, c.customer, map[string]any{"up_to_id": newest, "public_id": first}); n != 1 { // その注文の分だけ
		t.Errorf("1 つの注文だけ: 残り %v", n)
	}
	if n := read(customerInbox, c.customer, map[string]any{"up_to_id": newest, "public_id": nil}); n != 0 {
		t.Errorf("全部: 残り %v", n)
	}
	if got := c.inbox(customerInbox, c.customer); !got.Items[0].Read || len(got.Items) != 3 {
		t.Errorf("既読にしても、一覧には残る: %+v", got)
	}
	for _, body := range []map[string]any{{}, {"up_to_id": -1}, {"up_to_id": "x"}, {"up_to_id": 1, "public_id": strings.Repeat("A", 17)}, {"up_to_id": 1, "public_id": "\x00"}, {"up_to_id": 1, "x": 1}} {
		if code, b, _ := c.do("POST", customerInbox+"/read", c.customer, body); code != 422 {
			t.Errorf("%v: %d %s", body, code, b)
		}
	}
}

func TestStoreNotificationsAreSharedByTheStore(t *testing.T) {
	c := newContactShop(t)
	id := c.delivery()
	c.must("POST", "/api/orders/"+id+"/cancel", c.customer, nil, 200)
	manager, store := c.login("manager"), fmt.Sprintf("?store_id=%d", c.storeID(contactStore))
	got := c.inbox(storeInbox, c.staff)
	if got.Unread != 1 || c.inbox(storeInbox+store, manager).Unread != 1 {
		t.Fatalf("店の未読: %+v", got)
	}
	// 店の決まっていない店長が読んでも、店の未読は 1 つ
	c.must("POST", storeInbox+"/read"+store, manager, map[string]any{"up_to_id": got.Items[0].ID}, 200)
	if n := c.inbox(storeInbox, c.staff).Unread; n != 0 {
		t.Errorf("だれかが読めば既読: 残り %d", n)
	}
	body := map[string]any{"up_to_id": 1}
	for _, tc := range []struct {
		name, path string
		h          map[string]string
		status     int
		code       string
	}{
		{"店の無い店長", storeInbox, manager, 422, "store_required"},
		{"店の無い店長・無い店", storeInbox + "?store_id=9999", manager, 404, "store_not_found"},
		{"他店を指すスタッフ", storeInbox + fmt.Sprintf("?store_id=%d", c.storeID("rock-plaza")), c.staff, 404, "not_found"},
		{"店の経路に配達員", storeInbox, c.courier, 403, "forbidden"},
		{"配達員の経路に店", courierInbox, c.staff, 403, "forbidden"},
		{"配達員の経路に店長", courierInbox, manager, 403, "forbidden"},
		{"店の経路に顧客", storeInbox, c.customer, 401, "unauthorized"},
		{"配達員の経路に顧客", courierInbox, c.customer, 401, "unauthorized"},
	} {
		path, query, _ := strings.Cut(tc.path, "?")
		for _, req := range []struct {
			method, path string
			body         any
		}{{"GET", path, nil}, {"POST", path + "/read", body}} {
			code, b, _ := c.do(req.method, req.path+"?"+query, tc.h, req.body)
			if code != tc.status || !strings.Contains(string(b), `"code":"`+tc.code+`"`) {
				t.Errorf("%s・%s: %d %s", tc.name, req.method, code, b)
			}
		}
	}
}

func TestNotificationsAreListedUpTo30AndRemovedAfter30Days(t *testing.T) {
	c := newContactShop(t)
	id := c.pickup()
	for i := 0; i < 35; i++ {
		if i%contactMaxPerMinute == 0 {
			c.tick(2 * time.Minute)
		}
		c.send("/api/staff/orders/", c.staff, id, fmt.Sprintf("連絡 %d", i))
	}
	got := c.inbox(customerInbox, c.customer)
	if got.Unread != 35 || len(got.Items) != 30 || len(got.UnreadMessages) != 1 || got.UnreadMessages[0] != (unreadMessagesOut{id, 35}) {
		t.Fatalf("未読 %d・一覧 %d 件・連絡の未読 %v", got.Unread, len(got.Items), got.UnreadMessages)
	}
	for i := 1; i < len(got.Items); i++ {
		if got.Items[i].ID >= got.Items[i-1].ID {
			t.Fatal("新しい順でない")
		}
	}
	c.tick(noticeKeep - time.Minute) // 最後の 5 件より前が、30 日を過ぎる
	workerRunOnce()
	if n := c.inbox(customerInbox, c.customer).Unread; n != 5 {
		t.Errorf("30 日を過ぎたお知らせだけが消える: 残り %d", n)
	}
	t.Setenv("NOTIFIER", "webpush") // まだ許していない送り先は、起動で止める
	if err := checkStartup(); err == nil {
		t.Error("NOTIFIER の誤りで、起動が止まらない")
	}
}
