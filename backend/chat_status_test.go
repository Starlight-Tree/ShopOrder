package main

// チャットの「注文の状況」: 宅配の注文。

import (
	"fmt"
	"strings"
	"testing"
)

func TestChatTellsTheStatusOfADeliveryOrderInJapanese(t *testing.T) {
	s := newShop(t)
	freezeClock(&goldenNow)
	h, store := s.user(), "residential-main"
	latte := s.variant("cafe-latte", "M", "hot")
	addr := s.must("POST", "/api/addresses", h, map[string]any{"label": "自宅", "area_code": 1, "line": "アルカ市居住区1-4-2"}, 201)
	slots := s.must("GET", fmt.Sprintf("/api/stores/%d/slots?date=2026-11-27", s.storeID(store)), h, nil, 200)["slots"].([]any)
	s.must("PUT", "/api/cart", h, map[string]any{"store_id": s.storeID(store), "fulfillment": "delivery", "address_id": addr["id"], "slot_id": slots[0].(map[string]any)["id"]}, 200)
	s.must("PUT", fmt.Sprintf("/api/cart/items/%d", latte), h, map[string]any{"qty": 3}, 200)
	p := s.must("POST", "/api/cart/checkout-proposal", h, nil, 200)
	code, order := s.place(h, p["id"].(string))
	if code != 201 {
		t.Fatalf("宅配の注文: %d %v", code, order)
	}
	id := order["public_id"].(string)
	s.must("POST", "/api/orders/"+id+"/pay", h, nil, 200)
	staff := s.must("POST", "/api/staff/login", nil, map[string]any{"email": "staff-" + store + "@oasis-cafe.example", "password": goldenStaffPass}, 200)
	sh := map[string]string{"Authorization": "Bearer " + staff["token"].(string)}
	step := func(action string) {
		t.Helper()
		if action == "advance" {
			s.must("POST", "/api/staff/orders/"+id+"/mock-advance", sh, nil, 200)
			return
		}
		s.must("POST", "/api/staff/orders/"+id+"/transition", sh, map[string]any{"action": action}, 200)
	}
	step("accept")
	step("start")
	chat := s.newChat(h, store)
	for _, c := range []struct{ action, label string }{
		{"ready", "準備完了（配達員の手配中）"}, {"advance", "配達員が決定"}, {"advance", "集荷済み"}, {"advance", "配達中"},
	} {
		step(c.action)
		if r := chat.say(id + " の状態は"); !strings.Contains(r.text(), "状態は「"+c.label+"」です") {
			t.Errorf("%s のはず: %s", c.label, r.text())
		}
	}
	// あとから店頭の注文を入れて取り消しても、番号なしで聞けば、進行中の宅配の注文を答える
	newer := s.order(h, store, [][2]int{{latte, 1}})
	s.must("POST", fmt.Sprintf("/api/orders/%s/cancel", newer["public_id"]), h, nil, 200)
	if r := chat.say("注文の状況を教えて"); !strings.Contains(r.text(), id) || !strings.Contains(r.text(), "「配達中」") {
		t.Errorf("進行中の宅配の注文を答えるはず（%s）: %s", id, r.text())
	}
	step("advance")
	if r := chat.say(id + " の状態は"); !strings.Contains(r.text(), "状態は「お届け済み」です") {
		t.Errorf("お届け済みのはず: %s", r.text())
	}
	// どの状態にも、日本語の言い方がある（内部のコードを出さない）
	for _, f := range []string{"pickup", "delivery"} {
		for _, st := range allStatuses {
			if l := orderStatusLabel(orderOut{Status: st, Fulfillment: f}); l == st || l == "" {
				t.Errorf("%s・%s の言い方が無い", f, st)
			}
		}
	}
}
