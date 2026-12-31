package main

// チャットの宅配: 番地とメモがモデル・画面・ログに出ないこと、他人の住所を選べないこと、注文の出どころ。会話の流れは eval_test.go（g18・g26〜g32）。

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

// recordingModel は、渡された文（システムプロンプト・履歴・ツールの結果）を全部ためてから、模擬モデルに答えさせる。
type recordingModel struct{ seen strings.Builder }

func (m *recordingModel) reply(messages []chatMessage, tools []toolSpec) modelReply {
	for _, msg := range messages {
		fmt.Fprintln(&m.seen, msg.content, msg.data)
	}
	return mockChatModel{}.reply(messages, tools)
}

func TestChatDeliveryNeverShowsTheStreetAddress(t *testing.T) {
	s := newShop(t)
	freezeClock(&goldenNow)
	h := s.user()
	addAddress(s, h, "自宅", 1, "アルカ市居住区9-9-9")
	model := &recordingModel{}
	installModel(model)
	logs := captureLog(t)
	c := s.newChat(h, evalStore)
	var confirm map[string]any
	for _, say := range []string{"オアシスブレンドのMをホットで2つ", "宅配でお願い", "1番", "注文内容を確認"} {
		for _, card := range c.say(say).cards() {
			if card["kind"] == "confirm" {
				confirm = card["proposal"].(map[string]any)
			}
		}
	}
	if confirm == nil {
		t.Fatal("確認カードが出ていない")
	}
	stored := inTx(func(tx *tx) string {
		return tx.one("SELECT (SELECT string_agg(content || cards::text, ' ') FROM chat_messages WHERE thread_id = $1::uuid) || "+
			"(SELECT string_agg(args::text || result::text, ' ') FROM chat_tool_calls WHERE thread_id = $1::uuid) AS s", c.id).s("s")
	})
	for where, text := range map[string]string{"モデル": model.seen.String(), "保存した会話": stored, "ログ": logs.String()} {
		if where != "ログ" && !strings.Contains(text, "自宅") {
			t.Errorf("前提: %sに、住所の呼び名がある", where)
		}
		for _, secret := range addressSecrets {
			if strings.Contains(text, secret) {
				t.Errorf("%sに、番地かメモ（%s）が出ている", where, secret)
			}
		}
	}
	if strings.Contains(logs.String(), "自宅") || strings.Contains(logs.String(), "オアシスブレンド") {
		t.Error("ログに、会話の中身が出ている")
	}

	// 画面のボタンで確定した注文は、宅配で、出どころは chat。画面で確認した注文は screen
	code, order := s.place(h, confirm["id"].(string))
	if code != 201 || order["fulfillment"] != "delivery" || order["total_lumi"] != 1050.0 {
		t.Fatalf("宅配の注文: %d %v", code, order)
	}
	onScreen := s.order(s.user(), evalStore, [][2]int{{s.variant("americano", "M", "hot"), 1}})
	for id, want := range map[any]string{order["public_id"]: "chat", onScreen["public_id"]: "screen"} {
		if got := inTx(func(tx *tx) string { return tx.one("SELECT source FROM orders WHERE public_id = $1", id).s("source") }); got != want {
			t.Errorf("注文の出どころ %s（%s のはず）", got, want)
		}
	}
}

func TestSetFulfillmentChecksTheAddressAndKeepsTheCurrentChoice(t *testing.T) {
	s := newShop(t)
	freezeClock(&goldenNow)
	h, other := s.user(), s.user()
	addAddress(s, h, "自宅", 1, "アルカ市居住区9-9-9")
	addAddress(s, h, "別荘", 4, "アルカ市遺跡7-7-7")
	addAddress(s, other, "よその家", 1, "アルカ市居住区8-8-8")
	ids := map[string]int{}
	for _, r := range inTx(func(tx *tx) []row { return tx.all("SELECT id, label FROM addresses") }) {
		ids[r.s("label")] = r.i("id")
	}
	c := s.newChat(h, evalStore)
	ctx := inTx(func(tx *tx) *turnContext {
		th := tx.one("SELECT user_id, store_id FROM chat_threads WHERE id = $1", c.id)
		msg := tx.one("INSERT INTO chat_messages (thread_id, role, content, created_at) VALUES ($1, 'user', 'x', $2) RETURNING id", c.id, goldenNow)
		return &turnContext{threadID: c.id, userID: th.i("user_id"), storeID: th.i("store_id"), userMessageID: msg.i("id")}
	})
	n := 0
	call := func(name string, args map[string]any) toolResult {
		n++
		ctx.writes = 0
		return executeTool(ctx, toolCall{id: fmt.Sprintf("t-%d", n), name: name, args: args})
	}
	deliveryOf := func() map[string]any { d, _ := c.cart()["delivery"].(map[string]any); return d }

	for label, want := range map[string]string{"よその家": "address_not_found", "別荘": "out_of_zone"} {
		r := call("set_fulfillment", map[string]any{"kind": "delivery", "address_id": ids[label]})
		if r.ok || r.payload["error"] != want || strings.Contains(fmt.Sprint(r.payload), "よその家") {
			t.Errorf("%s: %v（%s のはず）", label, r.payload, want)
		}
	}
	if c.cart()["fulfillment"] != "pickup" {
		t.Error("断ったのに、カートが変わった")
	}
	if r := call("set_fulfillment", map[string]any{"kind": "delivery", "address_id": ids["自宅"]}); !r.ok {
		t.Fatalf("自分の住所: %v", r.payload)
	}
	slots := call("check_slots", map[string]any{"date": "2026-11-26"})
	first := asMap(asList(plain(slots.payload["slots"]))[0])
	if first["label"] != "11/26 13:00〜13:30" {
		t.Fatalf("いちばん早い枠: %v", first)
	}
	if r := call("set_fulfillment", map[string]any{"kind": "delivery", "slot_id": asInt(first["slot_id"])}); !r.ok {
		t.Fatalf("枠: %v", r.payload)
	}
	version := c.cart()["version"]
	call("set_fulfillment", map[string]any{"kind": "delivery"}) // 省略したら、今の選択のまま。版も上がらない
	if d := deliveryOf(); d == nil || d["address"] == nil || d["slot"] == nil || c.cart()["version"] != version {
		t.Errorf("選択が変わった: %v", d)
	}
	later := goldenNow.Add(3 * time.Hour) // 選んだ枠の締めを過ぎたら、枠だけ外して、選び直せる
	freezeClock(&later)
	if r := call("set_fulfillment", map[string]any{"kind": "delivery"}); !r.ok {
		t.Fatalf("締めを過ぎた枠で、宅配の操作ができない: %v", r.payload)
	}
	if d := deliveryOf(); d["address"] == nil || d["slot"] != nil {
		t.Errorf("住所は残し、枠は外すはず: %v", d)
	}
	if r := call("check_slots", map[string]any{"date": "2026-12-26"}); r.ok || r.payload["error"] != "invalid_date" {
		t.Errorf("8 日より先の日付: %v", r.payload)
	}
}

// 呼び名の % は、確認の文の合計を崩さない。
func TestChatDeliveryConfirmTextKeepsAPercentSignInTheAddressLabel(t *testing.T) {
	s := newShop(t)
	freezeClock(&goldenNow)
	h := s.user()
	addAddress(s, h, "100%の家", 1, "アルカ市居住区9-9-9")
	c := s.newChat(h, evalStore)
	for _, say := range []string{"オアシスブレンドのMをホットで2つ", "宅配でお願い", "1番"} {
		c.say(say)
	}
	r := c.say("注文内容を確認")
	if text := r.text(); !strings.Contains(text, "お届け先は「100%の家」（") || !strings.Contains(text, "合計は 1050 ルミです。") || strings.Contains(text, "%!") {
		t.Errorf("呼び名と合計が、そのまま出るはず: %s", text)
	}
}
