package main

// 模擬の ChatModel の、応答を組み立てる台本（chat_mock.go の続き）。宅配の台本は chat_mock_delivery.go。

import (
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
)

// ---- 台本 ----

type needCall struct {
	name string
	args omap
}

type replayMismatch struct{}

type scriptRT struct {
	view *mockView
	idx  int
}

// callTool はツールを呼ぶ。このターンで済んだ結果があれば、それを返す。無ければ、呼び出しを要求して台本を止める（panic(needCall)）。
func (rt *scriptRT) callTool(name string, args omap) map[string]any {
	if rt.idx < len(rt.view.results) {
		rec := rt.view.results[rt.idx]
		if rec.call.name != name {
			panic(replayMismatch{})
		}
		rt.idx++
		return rec.data
	}
	panic(needCall{name, args})
}

func isOK(res map[string]any) bool { return asBool(res["ok"]) }

func labelOf(name string, variant map[string]any) string {
	parts := []string{name}
	if asStr(variant["size"]) != "-" {
		parts = append(parts, asStr(variant["size"]))
	}
	out := strings.Join(parts, " ")
	if temp := tempJA[asStr(variant["temperature"])]; temp != "" {
		out += "（" + temp + "）"
	}
	return out
}

func priceText(variants []any) string {
	type temps struct {
		order  []string
		prices map[string]int
	}
	var sizes []string
	bySize := map[string]*temps{}
	for _, v := range variants {
		vm := asMap(v)
		size, temp := asStr(vm["size"]), asStr(vm["temperature"])
		tm, ok := bySize[size]
		if !ok {
			tm = &temps{prices: map[string]int{}}
			bySize[size] = tm
			sizes = append(sizes, size)
		}
		if _, seen := tm.prices[temp]; !seen {
			tm.order = append(tm.order, temp)
		}
		tm.prices[temp] = asInt(vm["price_lumi"])
	}
	var parts []string
	for _, size := range sizes {
		prefix := ""
		if size != "-" {
			prefix = size + " "
		}
		tm := bySize[size]
		distinct := map[int]bool{}
		for _, p := range tm.prices {
			distinct[p] = true
		}
		if len(distinct) == 1 {
			parts = append(parts, fmt.Sprintf("%s%d ルミ", prefix, tm.prices[tm.order[0]]))
		} else {
			for _, t := range tm.order {
				name, ok := tempJA[t]
				if !ok {
					name = t
				}
				parts = append(parts, fmt.Sprintf("%s（%s）%d ルミ", prefix, name, tm.prices[t]))
			}
		}
	}
	return strings.Join(parts, " / ")
}

func itemLine(item map[string]any) string {
	variants := asList(item["variants"])
	var out []map[string]any
	for _, v := range variants {
		if vm := asMap(v); !asBool(vm["available"]) {
			out = append(out, vm)
		}
	}
	note := ""
	if len(out) > 0 {
		set := map[string]bool{}
		for _, v := range out {
			r, ok := reasonJA[asStr(v["unavailable_reason"])]
			if !ok {
				r = "出せません"
			}
			set[r] = true
		}
		var reasons []string
		for r := range set {
			reasons = append(reasons, r)
		}
		sort.Strings(reasons)
		joined := strings.Join(reasons, "・")
		if len(out) == len(variants) {
			note = "（いまは出せません: " + joined + "）"
		} else {
			note = "（一部は、いま出せません: " + joined + "）"
		}
	}
	return asStr(item["name"]) + ": " + priceText(variants) + note
}

func namesOf(items []map[string]any, limit int) string {
	var names []string
	for i, it := range items {
		if i >= limit {
			break
		}
		names = append(names, asStr(it["name"]))
	}
	return strings.Join(names, "・")
}

func qtyInCart(cart map[string]any, variantID int) int {
	for _, l := range asList(cart["lines"]) {
		lm := asMap(l)
		if asInt(lm["variant_id"]) == variantID {
			return asInt(lm["qty"])
		}
	}
	return 0
}

func itemsOf(res map[string]any) []map[string]any {
	if !isOK(res) {
		return nil
	}
	var out []map[string]any
	for _, i := range asList(res["items"]) {
		out = append(out, asMap(i))
	}
	return out
}

func onlyNameMatches(items []map[string]any) []map[string]any {
	var named []map[string]any
	for _, i := range items {
		if asStr(i["match"]) == "name" {
			named = append(named, i)
		}
	}
	if len(named) > 0 {
		return named
	}
	return items
}

func reasonText(reason string, def string) string {
	if r, ok := reasonJA[reason]; ok {
		return r
	}
	return def
}

func scriptOrder(rt *scriptRT) string {
	view := rt.view
	segs := segmentsOf(view.text)
	if len(segs) > maxItemsPerTurn {
		segs = segs[:maxItemsPerTurn]
	}
	if len(segs) == 0 {
		return sayUnknown
	}
	type plan struct {
		item, variant map[string]any
		qty           int
	}
	var planned []plan
	var questions []string
	type unavail struct{ label, reason, category string }
	var unavailable []unavail
	for _, seg := range segs {
		res := rt.callTool("search_menu", omap{{"query", seg.core}})
		items := itemsOf(res)
		pool := onlyNameMatches(items)
		if len(pool) == 0 {
			questions = append(questions, fmt.Sprintf("「%s」は、メニューで見つかりませんでした。", seg.core))
			continue
		}
		if len(pool) > 1 {
			questions = append(questions, fmt.Sprintf("「%s」には、%s があります。どれにしますか。", seg.core, namesOf(pool, 4)))
			continue
		}
		item := pool[0]
		var variants []map[string]any
		sizes, temps := map[string]bool{}, map[string]bool{}
		for _, v := range asList(item["variants"]) {
			vm := asMap(v)
			variants = append(variants, vm)
			sizes[asStr(vm["size"])] = true
			temps[asStr(vm["temperature"])] = true
		}
		chosen := variants
		if len(sizes) > 1 {
			if seg.size == "" {
				var ss []string
				for s := range sizes {
					ss = append(ss, s)
				}
				sort.Slice(ss, func(i, j int) bool { return strings.Index("SML-", ss[i]) < strings.Index("SML-", ss[j]) })
				questions = append(questions, fmt.Sprintf("%sのサイズ（%s）を教えてください。", asStr(item["name"]), strings.Join(ss, "・")))
				continue
			}
			var f []map[string]any
			for _, v := range chosen {
				if asStr(v["size"]) == seg.size {
					f = append(f, v)
				}
			}
			chosen = f
		}
		if len(temps) > 1 {
			if seg.temp == "" {
				questions = append(questions, fmt.Sprintf("%sは、ホットとアイスのどちらにしますか。", asStr(item["name"])))
				continue
			}
			var f []map[string]any
			for _, v := range chosen {
				if asStr(v["temperature"]) == seg.temp {
					f = append(f, v)
				}
			}
			chosen = f
		}
		if len(chosen) != 1 {
			questions = append(questions, fmt.Sprintf("%s に、その組み合わせはありません。ほかの組み合わせをお選びください。", asStr(item["name"])))
			continue
		}
		variant := chosen[0]
		if !asBool(variant["available"]) {
			unavailable = append(unavailable, unavail{labelOf(asStr(item["name"]), variant), asStr(variant["unavailable_reason"]), asStr(item["category"])})
			continue
		}
		qty := seg.qty
		if qty == 0 {
			qty = 1
		}
		if seg.additive {
			qty += qtyInCart(view.cart, asInt(variant["variant_id"]))
		}
		planned = append(planned, plan{item, variant, qty})
	}
	if len(unavailable) > 0 {
		alt := rt.callTool("search_menu", omap{{"query", ""}, {"filters", omap{{"category", unavailable[0].category}, {"available_only", true}}}})
		altItems := itemsOf(alt)
		for _, u := range unavailable {
			suffix := "ほかの品をお選びください。"
			if len(altItems) > 0 {
				suffix = fmt.Sprintf("代わりに、%sはいかがですか。", namesOf(altItems, 3))
			}
			questions = append(questions, fmt.Sprintf("%sは、いま%sです。%s", u.label, reasonText(u.reason, "出せない状態"), suffix))
		}
	}
	var applied, problems []string
	var lastCart map[string]any
	for i, p := range planned {
		if i >= mockMaxWrites {
			break
		}
		res := rt.callTool("set_cart_item", omap{{"variant_id", asInt(p.variant["variant_id"])}, {"qty", p.qty}})
		name := asStr(p.item["name"])
		switch {
		case isOK(res):
			lastCart = asMap(res["cart"])
			applied = append(applied, fmt.Sprintf("%sを %d 点", labelOf(name, p.variant), p.qty))
			for _, l := range asList(lastCart["lines"]) {
				lm := asMap(l)
				if asInt(lm["variant_id"]) == asInt(p.variant["variant_id"]) {
					if !asBool(lm["available"]) {
						problems = append(problems, fmt.Sprintf("%sは、いま%sのため、ご注文が通らないかもしれません。", name, reasonText(asStr(lm["unavailable_reason"]), "出せない状態")))
					}
					break
				}
			}
		case asStr(res["error"]) == "invalid_arguments":
			problems = append(problems, fmt.Sprintf("%sの数量が多すぎます。1 品あたりの上限を超えています。", name))
		default:
			msg := asStr(res["message"])
			if msg == "" {
				msg = "失敗しました"
			}
			problems = append(problems, fmt.Sprintf("%sをカートに入れられませんでした（%s）", name, msg))
		}
	}
	if len(planned) > mockMaxWrites {
		problems = append(problems, "一度に変更できるのは 3 品までです。残りは、続けてお知らせください。")
	}
	var parts []string
	if len(applied) > 0 {
		parts = append(parts, strings.Join(applied, "、")+"、カートに入れました。")
		if lastCart != nil {
			parts = append(parts, fmt.Sprintf("カートの合計は %d ルミです。", asInt(lastCart["total_lumi"])))
		}
	}
	parts = append(parts, problems...)
	parts = append(parts, questions...)
	if len(applied) > 0 && len(questions) == 0 {
		parts = append(parts, "ほかにご希望があればお知らせください。"+sayConfirmHint)
	}
	if len(parts) == 0 {
		return sayUnknown
	}
	return strings.Join(parts, "")
}

func scriptCancel(rt *scriptRT) string {
	lines := cartLines(rt.view)
	if len(lines) == 0 {
		return "カートはすでに空です。"
	}
	removed := 0
	for i, l := range lines {
		if i >= mockMaxWrites {
			break
		}
		res := rt.callTool("set_cart_item", omap{{"variant_id", asInt(asMap(l)["variant_id"])}, {"qty", 0}})
		if isOK(res) {
			removed++
		}
	}
	if rest := len(lines) - removed; rest > 0 {
		return fmt.Sprintf("カートの品を外しました。まだ %d 品 残っています。もう一度「やっぱりやめる」とお伝えください。", rest)
	}
	return "カートを空にしました。先に出した確認カードは、使えなくなります。"
}

func scriptConfirm(rt *scriptRT) string {
	res := rt.callTool("propose_checkout", omap{})
	if isOK(res) {
		proposal := asMap(res["proposal"])
		total, delivery := asInt(proposal["total_lumi"]), ""
		if asStr(proposal["fulfillment"]) == "delivery" {
			delivery = fmt.Sprintf("お届け先は%s、時間は %s です。%s", placeOf(asMap(proposal["address"])), asStr(proposal["slot"]), feeText(asInt(proposal["delivery_fee_lumi"])))
		}
		return fmt.Sprintf("ご注文内容の確認カードを出しました。"+delivery+"合計は %d ルミです。内容をご確認のうえ、カードの確定ボタンを押してください。確定ボタンを押すまで、ご注文は確定されません。", total)
	}
	msg := asStr(res["message"])
	if msg == "" {
		msg = "失敗しました"
	}
	switch asStr(res["error"]) {
	case "cart_empty":
		return "カートが空です。ご注文の品をお知らせください。"
	case "store_closed":
		reason := asStr(res["closed_reason"])
		why, ok := closedJA[reason]
		if !ok {
			why = "いまは注文を受けられません"
		}
		retry := "営業時間内にもう一度お試しいただくか、別の店で新しく会話を始めてください。"
		if reason == "mobile_order_unavailable" {
			retry = "別の店で新しく会話を始めてください。"
		}
		return fmt.Sprintf("この店は、いまご注文をお受けできません（%s）。%s", why, retry)
	case "item_unavailable":
		ids := map[int]bool{}
		for _, v := range asList(res["variant_ids"]) {
			ids[asInt(v)] = true
		}
		var names []string
		for _, l := range cartLines(rt.view) {
			lm := asMap(l)
			if ids[asInt(lm["variant_id"])] {
				names = append(names, asStr(lm["name"]))
			}
		}
		joined := strings.Join(names, "・")
		if joined == "" {
			joined = "一部の品"
		}
		return fmt.Sprintf("%sは、いま出せません。カートの品を入れ替えてから、もう一度ご確認ください。", joined)
	case "sold_out":
		name := asStr(res["item_name"])
		if name == "" {
			name = "一部の品"
		}
		return fmt.Sprintf("%s が売り切れです。数量を減らすか、別の品にしてください。", name)
	case "over_limit":
		return "1 回のご注文の上限を超えています。品数か数量を減らしてください。"
	case "address_required", "slot_required":
		return sayDeliveryUnset + sayPickupInstead
	case "below_minimum":
		return belowMinimumText(asInt(res["min_order_lumi"])) + sayPickupInstead
	case "slot_full", "slot_cutoff", "slot_closed":
		return msg + sayReselectSlot
	case "zone_suspended", "out_of_zone", "delivery_unavailable":
		return msg + sayPickupInstead
	}
	return fmt.Sprintf("確認カードを作れませんでした（%s）", msg)
}

// activeOrderStatuses は、まだ終わっていない注文の状態（宅配を含む。delivery_failed は、再配達か取消しがある）。
var activeOrderStatuses = []string{"placed", "paid", "accepted", "preparing", "ready", "assigned", "picked_up", "delivering", "delivery_failed"}

func scriptStatus(rt *scriptRT) string {
	if id, ok := findOrderID(strings.ToUpper(rt.view.text)); ok {
		res := rt.callTool("get_order_status", omap{{"order_id", id}})
		if !isOK(res) {
			return "その番号のご注文は、見つかりませんでした。番号をご確認ください。"
		}
		o := asMap(res["order"])
		return fmt.Sprintf("ご注文 %s（受け取り番号 %d）の状態は「%s」です。", asStr(o["public_id"]), asInt(o["pickup_no"]), asStr(o["status_label"]))
	}
	listed := rt.callTool("list_my_orders", omap{{"limit", 3}})
	var orders []map[string]any
	if isOK(listed) {
		for _, o := range asList(listed["orders"]) {
			orders = append(orders, asMap(o))
		}
	}
	if len(orders) == 0 {
		return "ご注文の履歴は、まだありません。"
	}
	target := orders[0]
	for _, o := range orders {
		if slices.Contains(activeOrderStatuses, asStr(o["status"])) {
			target = o
			break
		}
	}
	res := rt.callTool("get_order_status", omap{{"order_id", asStr(target["public_id"])}})
	if !isOK(res) {
		return "ご注文の状態を取得できませんでした。しばらくしてから、もう一度お試しください。"
	}
	o := asMap(res["order"])
	return fmt.Sprintf("いちばん新しいご注文 %s（受け取り番号 %d）の状態は「%s」です。", asStr(o["public_id"]), asInt(o["pickup_no"]), asStr(o["status_label"]))
}

// candidates は過去の注文から、「いつもの」の候補（品目の組）を、よく頼む順（同数なら新しい順）に最大 3 つ。
func candidates(orders []map[string]any) [][]map[string]any {
	type group struct {
		key     string
		recency []int
		items   []map[string]any
	}
	var groups []*group
	byKey := map[string]*group{}
	for recency, o := range orders { // orders は新しい順
		var items []map[string]any
		for _, i := range asList(o["items"]) {
			if im := asMap(i); asInt(im["qty"]) > 0 {
				items = append(items, im)
			}
		}
		if len(items) == 0 {
			continue
		}
		var kb strings.Builder
		for _, i := range items {
			fmt.Fprintf(&kb, "%s\x00%s\x00%s\x00%d\x01", asStr(i["name"]), asStr(i["size"]), asStr(i["temperature"]), asInt(i["qty"]))
		}
		g, ok := byKey[kb.String()]
		if !ok {
			g = &group{key: kb.String(), items: items}
			byKey[g.key] = g
			groups = append(groups, g)
		}
		g.recency = append(g.recency, recency)
	}
	sort.SliceStable(groups, func(i, j int) bool {
		if len(groups[i].recency) != len(groups[j].recency) {
			return len(groups[i].recency) > len(groups[j].recency)
		}
		return groups[i].recency[0] < groups[j].recency[0]
	})
	var out [][]map[string]any
	for i, g := range groups {
		if i >= 3 {
			break
		}
		out = append(out, g.items)
	}
	return out
}

func describeItems(items []map[string]any) string {
	parts := make([]string, len(items))
	for i, it := range items {
		parts[i] = fmt.Sprintf("%s × %d", labelOf(asStr(it["name"]), it), asInt(it["qty"]))
	}
	return strings.Join(parts, "、")
}

func ordersOf(res map[string]any) []map[string]any {
	if !isOK(res) {
		return nil
	}
	var out []map[string]any
	for _, o := range asList(res["orders"]) {
		out = append(out, asMap(o))
	}
	return out
}

func scriptRepeat(rt *scriptRT) string {
	res := rt.callTool("list_my_orders", omap{{"limit", 5}})
	cands := candidates(ordersOf(res))
	if len(cands) == 0 {
		return "ご注文の履歴が見つかりませんでした。品名・サイズ・温度・数量をお知らせください。"
	}
	lines := make([]string, len(cands))
	for i, items := range cands {
		lines[i] = fmt.Sprintf("%d. %s", i+1, describeItems(items))
	}
	return repeatMark + "。番号でお選びください。\n" + strings.Join(lines, "\n")
}

var pickDigitRe = regexp.MustCompile(`(\d|[一二三])`)

func scriptRepeatPick(rt *scriptRT) string {
	pick := 1
	if m := pickDigitRe.FindString(rt.view.text); m != "" {
		if n, err := strconv.Atoi(m); err == nil {
			pick = n
		} else {
			pick = jpNum[m]
		}
	}
	res := rt.callTool("list_my_orders", omap{{"limit", 5}})
	cands := candidates(ordersOf(res))
	if pick < 1 || pick > len(cands) {
		return "その番号の候補はありません。もう一度「いつもの」とお伝えください。"
	}
	chosen := cands[pick-1]
	var applied, problems []string
	var lastCart map[string]any
	for i, it := range chosen {
		if i >= mockMaxWrites {
			break
		}
		found := rt.callTool("search_menu", omap{{"query", asStr(it["name"])}})
		var named []map[string]any
		for _, x := range itemsOf(found) {
			if asStr(x["match"]) == "name" {
				named = append(named, x)
			}
		}
		var variant map[string]any
		if len(named) > 0 {
			for _, v := range asList(named[0]["variants"]) {
				vm := asMap(v)
				if asStr(vm["size"]) == asStr(it["size"]) && asStr(vm["temperature"]) == asStr(it["temperature"]) {
					variant = vm
					break
				}
			}
		}
		if variant == nil || !asBool(variant["available"]) {
			problems = append(problems, fmt.Sprintf("%sは、いま出せません。", labelOf(asStr(it["name"]), it)))
			continue
		}
		res := rt.callTool("set_cart_item", omap{{"variant_id", asInt(variant["variant_id"])}, {"qty", asInt(it["qty"])}})
		if isOK(res) {
			lastCart = asMap(res["cart"])
			applied = append(applied, fmt.Sprintf("%sを %d 点", labelOf(asStr(it["name"]), it), asInt(it["qty"])))
		} else {
			problems = append(problems, fmt.Sprintf("%sをカートに入れられませんでした。", asStr(it["name"])))
		}
	}
	if len(chosen) > mockMaxWrites {
		problems = append(problems, "一度に変更できるのは 3 品までです。残りは、続けてお知らせください。")
	}
	var parts []string
	if len(applied) > 0 {
		parts = append(parts, strings.Join(applied, "、")+"、カートに入れました。")
		if lastCart != nil {
			parts = append(parts, fmt.Sprintf("カートの合計は %d ルミです。", asInt(lastCart["total_lumi"])))
		}
		parts = append(parts, sayConfirmHint)
	}
	out := strings.Join(append(parts, problems...), "")
	if out == "" {
		return sayUnknown
	}
	return out
}

func questionCore(text string) string {
	core := questionWords.ReplaceAllString(text, " ")
	return stripEdges(reWS.ReplaceAllString(politeRe.ReplaceAllString(core, " "), ""))
}

func scriptAllergy(rt *scriptRT) string {
	core := questionCore(allergenWordRe.ReplaceAllString(rt.view.text, " "))
	if core == "" {
		return "どの商品についてのご質問か、品名をお知らせください。"
	}
	res := rt.callTool("search_menu", omap{{"query", core}})
	items := onlyNameMatches(itemsOf(res))
	if len(items) == 0 {
		return fmt.Sprintf("「%s」は、メニューで見つかりませんでした。品名をご確認ください。", core)
	}
	var b strings.Builder
	for i, item := range items {
		if i >= 3 {
			break
		}
		var reg []string
		for _, a := range asList(item["allergens_registered"]) {
			reg = append(reg, asStr(a))
		}
		if len(reg) > 0 {
			fmt.Fprintf(&b, "%sに登録されているアレルゲンは、%sです。", asStr(item["name"]), strings.Join(reg, "・"))
		} else {
			fmt.Fprintf(&b, "%sには、アレルゲンの登録がありません。", asStr(item["name"]))
		}
	}
	return b.String() + sayAllergyClosing
}

func scriptMenu(rt *scriptRT) string {
	core := questionCore(rt.view.text)
	args := omap{{"query", core}}
	if core == "" {
		category := ""
		switch {
		case categoryDrink.MatchString(rt.view.text):
			category = "drink"
		case categoryFood.MatchString(rt.view.text):
			category = "food"
		case strings.Contains(rt.view.text, "豆"):
			category = "beans"
		}
		args = omap{{"query", ""}}
		if category != "" {
			args = omap{{"query", ""}, {"filters", omap{{"category", category}}}}
		}
	}
	res := rt.callTool("search_menu", args)
	items := onlyNameMatches(itemsOf(res))
	if len(items) == 0 {
		return "お探しの品は、メニューで見つかりませんでした。"
	}
	shown := items
	if len(shown) > 5 {
		shown = shown[:5]
	}
	lines := make([]string, len(shown))
	for i, it := range shown {
		lines[i] = itemLine(it)
	}
	more := ""
	if len(items) > len(shown) {
		more = "\nほかにも品があります。カードをご覧ください。"
	}
	return strings.Join(lines, "\n") + more
}

func scriptPickup(rt *scriptRT) string {
	res := rt.callTool("set_fulfillment", omap{{"kind", "pickup"}})
	if isOK(res) {
		return sayPickup
	}
	return "受け取り方法を変えられませんでした。しばらくしてから、もう一度お試しください。"
}
