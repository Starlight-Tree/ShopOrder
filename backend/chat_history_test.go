package main

import "testing"

// 確認カードから確定した注文は、会話を読み直したときに分かる（画面が、確定ボタンの代わりに注文番号を出す）。ほかの経路の注文は出さない。
func TestThreadShowsOrdersPlacedFromItsConfirmCards(t *testing.T) {
	s := newShop(t)
	h := s.user()
	c := s.newChat(h, "residential-main")
	propose := func() string {
		c.say("オアシスブレンドのMをホットで2つ")
		for _, card := range c.say("注文内容を確認").cards() {
			if card["kind"] == "confirm" {
				return card["proposal"].(map[string]any)["id"].(string)
			}
		}
		t.Fatal("確認カードが出ない")
		return ""
	}
	placed := func() any { return s.must("GET", "/api/chat/threads/"+c.id, h, nil, 200)["placed_orders"] }
	place := func(key, proposal string) string {
		return s.must("POST", "/api/orders", withHeader(h, "Idempotency-Key", key), map[string]any{"proposal_id": proposal}, 201)["public_id"].(string)
	}

	first := propose()
	if got := placed(); got != nil {
		t.Fatalf("確定の前なのに、注文が出た: %v", got)
	}
	order := place("chat-"+first, first)
	place("screen-key-000001", propose()) // 画面の冪等キーで確定した注文は、対応が分からないので出さない
	list, _ := placed().([]any)
	if len(list) != 1 {
		t.Fatalf("placed_orders = %v", list)
	}
	if got := asMap(list[0]); got["proposal_id"] != first || got["public_id"] != order {
		t.Errorf("placed_orders = %v（提案 %s・注文 %s のはず）", got, first, order)
	}
}
