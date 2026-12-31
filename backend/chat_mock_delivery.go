package main

// 模擬の ChatModel の、宅配の台本（chat_mock_scripts.go の続き）。「宅配で」→ 住所を選ぶ → 時間枠を選ぶ → 送料と合計を伝える。
//   - 住所と時間枠は、番号をつけた文で出して、次の発話の番号（時間枠は「18:00」の形も）で選んでもらう。番号は、前の発話の文から、呼び名・時刻に戻して照合する
//     （発話の間に、住所や枠の並びが変わっても、別のものを選ばない）
//   - 住所は、呼び名とエリアだけ。番地は、ツールの結果に無い。登録した住所が 1 つだけなら、聞かずにそれを選ぶ（確認カードにも出る）
//   - 時刻を使うのは、枠を調べる日付を決めるところだけ

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

var (
	addressWordRe = regexp.MustCompile(`住所|届け先`)
	tomorrowRe    = regexp.MustCompile(`明日|あした`)
	addressLineRe = regexp.MustCompile(`(?m)^\d+\. 「(.+)」（(.+)）$`)
	slotLineRe    = regexp.MustCompile(`(?m)^\d+\. (\d+/\d+) (\d{2}:\d{2})〜`)
	slotTimeRe    = regexp.MustCompile(`(\d{1,2})(?::(\d{2})|時(半)?)`)
)

var slotReasonJA = map[string]string{
	"storm_warning":            "砂嵐の警報のため、このお届け先への宅配は、いま受け付けていません。",
	"mobile_order_unavailable": "この店はモバイルオーダーに対応していません。",
}

// pickedNumber は返事の番号（「2番」「二」。「最初」などは 1）。
func pickedNumber(text string) int {
	m := pickDigitRe.FindString(text)
	if n, err := strconv.Atoi(m); err == nil {
		return n
	}
	if n, ok := jpNum[m]; ok {
		return n
	}
	return 1
}

// pickedAddress は、候補を出した発話 prevText のうち、返事が選んだ行（1 から。選んでいなければ 0）。番号か、呼び名で選ぶ。
func pickedAddress(text, prevText string) int {
	lines := addressLineRe.FindAllStringSubmatch(prevText, -1)
	if isNumberPick(text) {
		if n := pickedNumber(text); n >= 1 && n <= len(lines) {
			return n
		}
		return 0
	}
	for i, l := range lines {
		if strings.Contains(text, l[1]) {
			return i + 1
		}
	}
	return 0
}

func placeOf(address map[string]any) string {
	return fmt.Sprintf("「%s」（%s）", asStr(address["label"]), asStr(address["area"]))
}

func feeText(fee int) string {
	if fee == 0 {
		return "送料は無料です。"
	}
	return fmt.Sprintf("送料は %d ルミです。", fee)
}

func belowMinimumText(minimum int) string {
	return fmt.Sprintf("宅配の最低注文額は %d ルミです。品を足してください。", minimum)
}

func deliverableAddresses(res map[string]any) []map[string]any {
	var out []map[string]any
	for _, a := range asList(res["addresses"]) {
		if am := asMap(a); asBool(am["deliverable"]) {
			out = append(out, am)
		}
	}
	return out
}

func scriptDelivery(rt *scriptRT) string {
	res := rt.callTool("set_fulfillment", omap{{"kind", "delivery"}})
	if !isOK(res) {
		return deliveryRefusal(res)
	}
	addresses := deliverableAddresses(res)
	chosen := asMap(asMap(asMap(res["cart"])["delivery"])["address"])
	if len(addresses) > 1 && (chosen == nil || addressWordRe.MatchString(rt.view.text)) {
		return askAddress(addresses)
	}
	if chosen == nil {
		return chooseAddress(rt, addresses[0])
	}
	for _, a := range addresses {
		if asInt(a["address_id"]) == asInt(chosen["id"]) {
			return offerSlots(rt, a)
		}
	}
	return askAddress(addresses)
}

func deliveryRefusal(res map[string]any) string {
	switch asStr(res["error"]) {
	case "no_deliverable_address":
		if len(asList(res["addresses"])) == 0 {
			return sayNoAddress + sayPickupInstead
		}
		var areas []string
		for _, a := range asList(res["delivery_areas"]) {
			areas = append(areas, asStr(a))
		}
		return fmt.Sprintf("ご登録の住所へは、この店からお届けできません。お届けできるエリアは、%sです。%s", strings.Join(areas, "・"), sayPickupInstead)
	}
	return asStr(res["message"]) + sayPickupInstead
}

func askAddress(addresses []map[string]any) string {
	lines := make([]string, len(addresses))
	for i, a := range addresses {
		lines[i] = fmt.Sprintf("%d. %s", i+1, placeOf(a))
	}
	return addressMark + "。番号でお知らせください。\n" + strings.Join(lines, "\n")
}

func chooseAddress(rt *scriptRT, address map[string]any) string {
	res := rt.callTool("set_fulfillment", omap{{"kind", "delivery"}, {"address_id", asInt(address["address_id"])}})
	if !isOK(res) {
		return deliveryRefusal(res)
	}
	return offerSlots(rt, address)
}

func scriptAddressPick(rt *scriptRT) string {
	line := addressLineRe.FindAllStringSubmatch(rt.view.prevText, -1)[pickedAddress(rt.view.text, rt.view.prevText)-1]
	res := rt.callTool("set_fulfillment", omap{{"kind", "delivery"}})
	if !isOK(res) {
		return deliveryRefusal(res)
	}
	addresses := deliverableAddresses(res)
	for _, a := range addresses {
		if asStr(a["label"]) == line[1] && asStr(a["area"]) == line[2] {
			return chooseAddress(rt, a)
		}
	}
	return askAddress(addresses) // 選んだ住所が、もう無い
}

// offerSlots は選べる時間枠を出す。その日に無ければ、次の日を見る。
func offerSlots(rt *scriptRT, address map[string]any) string {
	day := dateOf(localNow())
	if tomorrowRe.MatchString(rt.view.text) {
		day = day.addDays(1)
	}
	for i := 0; i < slotDaysTried; i++ {
		res := rt.callTool("check_slots", omap{{"date", day.addDays(i).String()}})
		if !isOK(res) {
			return deliveryRefusal(res)
		}
		if why, ok := slotReasonJA[asStr(res["reason"])]; ok {
			return why + sayPickupInstead
		}
		slots := asList(res["slots"])
		if len(slots) == 0 {
			continue
		}
		var lines []string
		for n, s := range slots {
			if n < slotsOffered {
				lines = append(lines, fmt.Sprintf("%d. %s", n+1, asStr(asMap(s)["label"])))
			}
		}
		more := ""
		if len(slots) > slotsOffered {
			more = "\nほかの時間は、「18:00」のようにお知らせください。"
		}
		return fmt.Sprintf("お届け先は%sです。%s。番号でお知らせください。\n%s%s", placeOf(address), slotMark, strings.Join(lines, "\n"), more)
	}
	return "選べる時間枠が、見つかりませんでした。" + sayPickupInstead
}

func scriptSlotPick(rt *scriptRT) string {
	lines := slotLineRe.FindAllStringSubmatch(rt.view.prevText, -1)
	if len(lines) == 0 {
		return sayUnknown
	}
	date, clock := lines[0][1], ""
	if m := slotTimeRe.FindStringSubmatch(rt.view.text); m != nil { // 「18:00」「18時」「18時半」。日付は、候補と同じ日
		hour, _ := strconv.Atoi(m[1])
		minute := m[2]
		if minute == "" {
			minute = "00"
		}
		if m[3] != "" {
			minute = "30"
		}
		clock = fmt.Sprintf("%02d:%s", hour, minute)
	} else if n := pickedNumber(rt.view.text); n >= 1 && n <= len(lines) {
		date, clock = lines[n-1][1], lines[n-1][2]
	} else {
		return "その番号の時間はありません。もう一度「宅配で」とお伝えください。"
	}
	day := dateOf(localNow())
	for i := 0; i <= slotDaysAhead; i++ {
		if d := day.addDays(i); fmt.Sprintf("%d/%d", d.m, d.d) == date {
			day = d
			break
		}
	}
	res := rt.callTool("check_slots", omap{{"date", day.String()}})
	for _, s := range asList(res["slots"]) {
		slot := asMap(s)
		if label := asStr(slot["label"]); strings.HasPrefix(label, date+" "+clock+"〜") {
			return chooseSlot(rt, slot, label)
		}
	}
	return "その時間は、いま選べません。もう一度「宅配で」とお伝えいただくと、選べる時間をご案内します。"
}

func chooseSlot(rt *scriptRT, slot map[string]any, label string) string {
	res := rt.callTool("set_fulfillment", omap{{"kind", "delivery"}, {"slot_id", asInt(slot["slot_id"])}})
	if !isOK(res) {
		return asStr(res["message"]) + sayReselectSlot
	}
	cart := asMap(res["cart"])
	out := fmt.Sprintf("お届けの時間を %s にしました。", label)
	if len(asList(cart["lines"])) == 0 {
		return out + "ご注文の品をお知らせください。"
	}
	delivery := asMap(cart["delivery"])
	for _, issue := range asList(delivery["issues"]) {
		if asStr(issue) == "below_minimum" {
			return out + belowMinimumText(asInt(delivery["min_order_lumi"]))
		}
	}
	return out + feeText(asInt(cart["delivery_fee_lumi"])) + fmt.Sprintf("カートの合計は %d ルミです。", asInt(cart["total_lumi"])) + sayConfirmHint
}
