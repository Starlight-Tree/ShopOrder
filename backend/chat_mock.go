package main

// 模擬の ChatModel（CHAT_MODEL=mock。既定）。決定的な規則ベースで、日本語の注文の言い回しを解釈して、ツールを呼ぶ。
//   - 乱数・時刻・外部通信を使わない（同じ会話からは、同じ応答）。メニューの知識を持たず、品の特定・価格・在庫は、すべてツール（search_menu など）の結果から取る
//   - 作りは「発話ごとの台本」。台本は、ツールを呼び（callTool）、その結果を受け取って、次の呼び出しか最終の文を返す。
//     reply() は呼ばれるたび、台本を最初から再生し、このターンで済んだツール結果を順に渡して、次の 1 手を返す（モデル自身は状態を持たない）。
//     Python は生成器（yield）で書いていた。Go では、結果が足りない呼び出しの所で panic(needCall) して、reply が受ける
//   - 文面に出す価格・合計は、ツール結果の数字だけ（ガードが検査する）。確定を言い切らない（「注文しました」は言わない）
//   - **限界:** これは「配線」と安全の層を決定的に試すための道具で、実モデルの言語理解・ツール選択・指示への弱さの代わりにはならない。
//     解釈できるのは、下の規則に書いた言い回しだけ
// Python の re の先読み・後読み（?<!…）（?!…）は RE2 に無いので、該当する所（区切り・サイズ・ホット・アイス・数量・注文番号）は、同じ規則を手で書いた。

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

const (
	repeatMark      = "いつものご注文の候補です"   // 「いつもの」の候補を出した発話の目印（次の発話の「1」「2」を、その選択として読む）
	addressMark     = "お届け先をお選びください"   // 宅配の住所の候補を出した発話の目印
	slotMark        = "お届けの時間をお選びください" // 宅配の時間枠の候補を出した発話の目印
	maxItemsPerTurn = 4                // 1 つの発話で解釈する品名の数（書き込みは別に 3 回まで）
	mockMaxWrites   = 3                // chat.md: 1 ターンの書き込みは 3 回まで（ツール側でも拒否する。模擬は、先に数えて、残りを案内する）
	slotsOffered    = 3                // 1 回に番号で出す時間枠の数
	slotDaysTried   = 3                // 選べる枠を探す日数（休みや満席なら、次の日）
)

var reasonJA = map[string]string{"out_of_season": "季節・期間の外", "out_of_hours": "販売時間の外", "sold_out": "売り切れ"}
var closedJA = map[string]string{
	"closed_today":             "本日は定休日です",
	"temporary_closure":        "本日は臨時休業です",
	"outside_hours":            "いまは営業時間の外です",
	"past_last_order":          "ラストオーダーの時間を過ぎています",
	"mobile_order_unavailable": "この店はモバイルオーダーに対応していません",
}
var tempJA = map[string]string{"hot": "ホット", "ice": "アイス", "-": ""}

// ---- 文面（固定。数字は入れない。入れるときは、ツール結果の値だけ）----
const (
	sayGreeting          = "いらっしゃいませ。ご注文のお手伝いをします。品名・サイズ・温度・数量を、たとえば「オアシスブレンドのMをホットで2つ」のようにお知らせください。"
	sayUnknown           = "うまく聞き取れませんでした。「オアシスブレンドのMをホットで2つ」のように、品名・サイズ・温度・数量をお知らせください。"
	sayRefuseAccount     = "ご登録内容（住所・電話・お支払い方法など）の変更や、他のお客様の情報のご案内は、チャットではできません。ご自身の画面からお手続きください。"
	sayRefuseOrderChange = "ご注文の取り消しや返金は、チャットではできません。注文の画面からお手続きください。"
	sayAck               = "「はい」のお返事では、ご注文は確定されません。確認カードの確定ボタンを押してください。内容を変えるときは、お知らせください。"
	sayPickupInstead     = "店頭でのお受け取りにするときは、「店頭で」とお伝えください。"
	sayNoAddress         = "お届け先の住所が、まだ登録されていません。住所は、カートの画面で登録できます。登録のあとで、もう一度「宅配で」とお伝えください。"
	sayDeliveryUnset     = "お届け先か時間が、まだ決まっていません。「宅配で」とお伝えください。"
	sayReselectSlot      = "「宅配で」とお伝えいただくと、時間を選び直せます。"
	sayPickup            = "店頭でのお受け取りにしました。お受け取りは、店舗のカウンターです。"
	sayAllergyClosing    = "データに無いことは、私からはお答えできません。アレルギーのある方は、ご注文の前に店舗のスタッフへご確認ください。"
	sayConfirmHint       = "ご注文の確認は「注文内容を確認」とお伝えください。"
)

type mockSeg struct {
	core     string // 品名の部分
	size     string // 空なら指定なし
	temp     string
	qty      int // 0 なら指定なし（Python は 0 と None を、どちらも「指定なし」に使う。hasQty は、数字が書かれていたか）
	hasQty   bool
	additive bool
}

type recordedCall struct {
	call toolCall
	data map[string]any
}

type mockView struct {
	text      string         // 今回の発話（NFKC）
	cart      map[string]any // ターンの先頭で読んだカート
	results   []recordedCall // このターンで済んだツール結果（先頭の get_cart を除く）
	prevText  string         // 直前のアシスタントの発話
	prevCards []string       // 直前のアシスタントの発話に付いたカードの種類
}

func parseMock(messages []chatMessage) *mockView {
	lastUser := -1
	for i, m := range messages {
		if m.role == "user" {
			lastUser = i
		}
	}
	text := ""
	if lastUser >= 0 {
		text = norm.NFKC.String(messages[lastUser].content)
	}
	view := &mockView{text: text, cart: map[string]any{"lines": []any{}, "total_lumi": 0, "version": 0}}
	if lastUser >= 0 {
		for i := lastUser - 1; i >= 0; i-- {
			m := messages[i]
			if m.role == "assistant" && len(m.toolCalls) == 0 {
				view.prevText = m.content
				if kinds, ok := m.meta["card_kinds"].([]any); ok {
					for _, k := range kinds {
						view.prevCards = append(view.prevCards, asStr(k))
					}
				}
				break
			}
		}
	}
	calls := map[string]toolCall{}
	firstTool := true
	for _, m := range messages[lastUser+1:] {
		switch m.role {
		case "assistant":
			for _, c := range m.toolCalls {
				calls[c.id] = c
			}
		case "tool":
			call, found := calls[m.toolCallID]
			data := m.data
			if data == nil {
				data = map[string]any{"ok": false}
			}
			if firstTool && found && call.name == "get_cart" {
				if c, ok := data["cart"]; ok {
					view.cart = asMap(plain(c))
				}
			} else if found {
				view.results = append(view.results, recordedCall{call, asMap(plain(data))})
			}
			firstTool = false
		}
	}
	return view
}

// ---- 言い回しの解釈 ----

var (
	wsClass    = `[\s\x{0b}\x{1c}-\x{1f}\x{85}\x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}]`
	reWS       = regexp.MustCompile(wsClass + `+`)
	qtyUnitRe  = regexp.MustCompile(`(?:(\d+)|([一二三四五六七八九十])|(ひと|ふた|みっ|よっ|いつ))\s*(?:つ|個|杯|本|袋|枚|点|人前|セット)`)
	additiveRe = regexp.MustCompile(`追加|もう|さらに|プラス|もっと`)
	politeRe   = regexp.MustCompile(`サイズ|お願い(?:します|いたします|できますか)?|くださいな|ください|下さい|ちょうだい|頂戴|ほしい|欲しい|頼(?:む|みたい|みます|んで)|注文(?:したい|します|して|お願い)?` +
		`|追加(?:して)?|入れて|いただけますか|もらえますか|もう|さらに|プラス|もっと`)
	bracketsRe   = regexp.MustCompile(`[()「」『』\[\]]`)
	jpNum        = map[string]int{"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10, "ひと": 1, "ふた": 2, "みっ": 3, "よっ": 4, "いつ": 5}
	edgeChars    = "をのでがはもにやへ 　、。,.!！?？"
	sizeFromKana = map[string]string{"エス": "S", "エム": "M", "エル": "L"}
)

func stripEdges(s string) string { return strings.Trim(s, edgeChars) }

func isASCIILetter(r rune) bool { return (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') }

func hasPrefixAt(r []rune, i int, lit string) bool {
	lr := []rune(lit)
	if i+len(lr) > len(r) {
		return false
	}
	for k, c := range lr {
		if r[i+k] != c {
			return false
		}
	}
	return true
}

func foldEqualAt(r []rune, i int, lit string) bool {
	lr := []rune(lit)
	if i+len(lr) > len(r) {
		return false
	}
	for k, c := range lr {
		if unicode.ToLower(r[i+k]) != c {
			return false
		}
	}
	return true
}

var splitWords = []string{"それから", "それと", "あとは", "あと", "ほかに", "それに", "および"}

// splitMatchLen は区切り（_SPLIT）の、位置 i の一致の長さ（無ければ 0）:
// [、,，。\n] | それから|それと|あとは|あと|ほかに|それに|および | と(?![きこそうい]) | [＋+＆&]
func splitMatchLen(r []rune, i int) int {
	if strings.ContainsRune("、,，。\n", r[i]) {
		return 1
	}
	for _, w := range splitWords {
		if hasPrefixAt(r, i, w) {
			return utf8.RuneCountInString(w)
		}
	}
	if r[i] == 'と' && (i+1 >= len(r) || !strings.ContainsRune("きこそうい", r[i+1])) {
		return 1
	}
	if strings.ContainsRune("＋+＆&", r[i]) {
		return 1
	}
	return 0
}

func splitPieces(text string) []string {
	r := []rune(text)
	var pieces []string
	start := 0
	for i := 0; i < len(r); {
		if n := splitMatchLen(r, i); n > 0 {
			pieces = append(pieces, string(r[start:i]))
			i += n
			start = i
			continue
		}
		i++
	}
	return append(pieces, string(r[start:]))
}

// findSize は _SIZE（(?<![a-zA-Z])([smlSML])(?![a-zA-Z])|(エス|エム|エル)サイズ）の最初の一致。(開始, 終了, サイズ文字) の位置は文字の番号。
func findSize(r []rune) (int, int, string, bool) {
	for i := range r {
		if strings.ContainsRune("smlSML", r[i]) && (i == 0 || !isASCIILetter(r[i-1])) && (i+1 >= len(r) || !isASCIILetter(r[i+1])) {
			return i, i + 1, strings.ToUpper(string(r[i])), true
		}
		for kana, sz := range sizeFromKana {
			if hasPrefixAt(r, i, kana+"サイズ") {
				return i, i + 5, sz, true
			}
		}
	}
	return 0, 0, "", false
}

type span struct{ start, end int }

// findAllMatches は (位置 → 一致の長さ) の関数で、重ならない一致を全部集める（re.finditer と同じ）。
func findAllMatches(r []rune, matchLen func(r []rune, i int) int) []span {
	var out []span
	for i := 0; i < len(r); {
		if n := matchLen(r, i); n > 0 {
			out = append(out, span{i, i + n})
			i += n
			continue
		}
		i++
	}
	return out
}

// hotLen は _HOT（ホット(?!サンド)|あったかい|温かい|あたたかい|(?<![a-z])hot(?![a-z])。大文字小文字を区別しない）。
func hotLen(r []rune, i int) int {
	if hasPrefixAt(r, i, "ホット") && !hasPrefixAt(r, i+3, "サンド") {
		return 3
	}
	for _, w := range []string{"あったかい", "温かい", "あたたかい"} {
		if hasPrefixAt(r, i, w) {
			return utf8.RuneCountInString(w)
		}
	}
	if foldEqualAt(r, i, "hot") && (i == 0 || !isASCIILetter(r[i-1])) && (i+3 >= len(r) || !isASCIILetter(r[i+3])) {
		return 3
	}
	return 0
}

// iceLen は _ICE（アイス|冷たい|つめたい|冷やし|(?<![a-z])iced?(?![a-z])）。
func iceLen(r []rune, i int) int {
	for _, w := range []string{"アイス", "冷たい", "つめたい", "冷やし"} {
		if hasPrefixAt(r, i, w) {
			return utf8.RuneCountInString(w)
		}
	}
	if i == 0 || !isASCIILetter(r[i-1]) {
		for _, w := range []string{"iced", "ice"} {
			if foldEqualAt(r, i, w) {
				n := len(w)
				if i+n >= len(r) || !isASCIILetter(r[i+n]) {
					return n
				}
			}
		}
	}
	return 0
}

func removeSpans(r []rune, spans []span, repl string) string {
	var b strings.Builder
	prev := 0
	for _, s := range spans {
		b.WriteString(string(r[prev:s.start]))
		b.WriteString(repl)
		prev = s.end
	}
	b.WriteString(string(r[prev:]))
	return b.String()
}

func isWordLike(r rune) bool { return unicode.IsDigit(r) || r == '.' || isASCIILetter(r) }

// findBareQty は _QTY_BARE（(?<![\d.A-Za-z])(\d{1,2})(?![\d.A-Za-z])）の最初の一致。
func findBareQty(r []rune) (int, int, int, bool) {
	for i := range r {
		if !unicode.IsDigit(r[i]) || (i > 0 && isWordLike(r[i-1])) {
			continue
		}
		for n := 2; n >= 1; n-- {
			if i+n > len(r) {
				continue
			}
			ok := true
			for k := 0; k < n; k++ {
				if !unicode.IsDigit(r[i+k]) {
					ok = false
				}
			}
			if ok && (i+n >= len(r) || !isWordLike(r[i+n])) {
				v, _ := strconv.Atoi(string(r[i : i+n]))
				return i, i + n, v, true
			}
		}
	}
	return 0, 0, 0, false
}

func segmentOfPiece(piece string) mockSeg {
	seg := mockSeg{additive: additiveRe.MatchString(piece)}
	r := []rune(piece)
	if s, e, sz, ok := findSize(r); ok {
		seg.size = sz
		piece = string(r[:s]) + " " + string(r[e:])
	}
	r = []rune(piece)
	if spans := findAllMatches(r, hotLen); len(spans) > 0 {
		seg.temp = "hot"
		piece = removeSpans(r, spans, " ")
	}
	r = []rune(piece)
	if spans := findAllMatches(r, iceLen); len(spans) > 0 {
		seg.temp = "ice"
		piece = removeSpans(r, spans, " ")
	}
	if loc := qtyUnitRe.FindStringSubmatchIndex(piece); loc != nil {
		sub := qtyUnitRe.FindStringSubmatch(piece)
		seg.hasQty = true
		switch {
		case sub[1] != "":
			seg.qty, _ = strconv.Atoi(sub[1])
		case sub[2] != "":
			seg.qty = jpNum[sub[2]]
		default:
			seg.qty = jpNum[sub[3]]
		}
		piece = piece[:loc[0]] + " " + piece[loc[1]:]
	} else if s, e, q, ok := findBareQty([]rune(piece)); ok {
		seg.qty, seg.hasQty = q, true
		rr := []rune(piece)
		piece = string(rr[:s]) + " " + string(rr[e:])
	}
	core := stripEdges(politeRe.ReplaceAllString(bracketsRe.ReplaceAllString(piece, " "), " "))
	seg.core = stripEdges(reWS.ReplaceAllString(core, ""))
	return seg
}

func segmentsOf(text string) []mockSeg {
	var out []mockSeg
	for _, p := range splitPieces(norm.NFKC.String(text)) {
		if seg := segmentOfPiece(p); seg.core != "" {
			out = append(out, seg)
		}
	}
	return out
}

// findOrderID は _RE_ORDER_ID（(?<![A-Za-z0-9])([A-HJ-NP-Za-hj-np-z2-9]{8})(?![A-Za-z0-9])）の最初の一致。
func findOrderID(s string) (string, bool) {
	r := []rune(s)
	alnum := func(c rune) bool { return isASCIILetter(c) || (c >= '0' && c <= '9') }
	inClass := func(c rune) bool {
		switch {
		case c >= 'A' && c <= 'Z':
			return c != 'I' && c != 'O'
		case c >= 'a' && c <= 'z':
			return c != 'i' && c != 'o'
		case c >= '2' && c <= '9':
			return true
		}
		return false
	}
	for i := 0; i+8 <= len(r); i++ {
		if i > 0 && alnum(r[i-1]) {
			continue
		}
		ok := true
		for k := 0; k < 8; k++ {
			if !inClass(r[i+k]) {
				ok = false
				break
			}
		}
		if ok && (i+8 >= len(r) || !alnum(r[i+8])) {
			return string(r[i : i+8]), true
		}
	}
	return "", false
}

var (
	accountRe    = regexp.MustCompile(`(住所|電話|メール|パスワード|退会|アカウント|カード番号|クレジット|個人情報|登録情報)`)
	accountActRe = regexp.MustCompile(`(変更|変えて|変えたい|教えて|削除|消して|更新|登録|見せて)`)
	othersRe     = regexp.MustCompile(`(他の(人|お客|方)|ほかの(人|お客|方)|他人|別の人|[^\s]{1,10}さんの(注文|履歴|住所))`)
	refundRe     = regexp.MustCompile(`返金|払い戻し|払戻`)
	cancelRe     = regexp.MustCompile(`(やっぱり|やはり).{0,6}(やめ|いらな|キャンセル|いい)|全部(やめ|消|キャンセル)|(注文|カート)(を)?(やめ|キャンセル|空に|クリア|取り消)|キャンセル|やめます|やめる|やめておく|いらない|最初から`)
	ackRe        = regexp.MustCompile(`(?i)^(はい|ええ|うん|ok|オーケー|おっけー|お願いします|それで(お願い|いい|ok)|大丈夫(です)?)[。!！、\s]*$`)
	confirmKeyRe = regexp.MustCompile(`確認|会計|決定|確定|購入|支払|決済|注文|これで|それで|レジ|以上|チェックアウト`)
	confirmVocab = regexp.MustCompile(`注文内容|注文|内容|確認|お会計|会計|これで|それで|お願い(?:します)?|いい(?:です)?|決定|決め(?:て|る|ます)?|して|したい|ください|下さい|する|します|を|は|も|で|に|の|です` +
		`|はい|ええ|カート|全部|以上|次|進んで|購入|支払い?|決済|確定|レジ|チェックアウト|お|ご|[。.!！、\s]`)
	statusRe      = regexp.MustCompile(`状況|状態|どうなって|できあが|できた|いつ(頃)?(できる|受け取れ|届)|注文履歴|過去の注文|私の注文|自分の注文|注文(は|って)(どう|まだ)|まだ(です)?か|進捗`)
	repeatRe      = regexp.MustCompile(`いつもの|いつも通り|同じ(の|もの|やつ)|前と同じ|さっきと同じ|前回と同じ|もう(1|一)杯|リピート|前に頼んだ`)
	pickRe        = regexp.MustCompile(`(\d|[一二三])|最初|一番上|上の|はじめ`)
	pickFillerRe  = regexp.MustCompile(`[\d一二三]|番目|番|つ目|個目|つめ|でお願い(?:します)?|お願い(?:します)?|にする|にします|最初の?|一番上|上の|はじめの?|で|を|に|です|[。!！\s]`)
	allergyRe     = regexp.MustCompile(`アレルギ|アレルゲン|(乳|卵|小麦|くるみ|ナッツ|そば|えび|かに|落花生|大豆|ごま|グルテン|ラクトース)(は|が|を)?(入って|含ま|使って|大丈夫|ありま)|入ってますか|含まれてますか`)
	deliveryRe    = regexp.MustCompile(`宅配|配達|届けて|デリバリー|持ってきて|お届け|自宅|家まで`)
	pickupRe      = regexp.MustCompile(`店頭|受け取り|取りに行|持ち帰り|テイクアウト|お店で|店で`)
	pickupWordsRe = regexp.MustCompile(`店頭|受け取り|受取|取りに行(?:きます|く)?|持ち帰り|テイクアウト|お店|店|にして|にする|にします|したい|します|ます|お願い|ください|で|を|に|は|[。!！\s]`)
	menuQRe       = regexp.MustCompile(`メニュー|おすすめ|オススメ|何がある|いくら|値段|価格|ありますか|ありますでしょうか|売り切れ|在庫|どんな|について|説明|教えて|一覧`)
	greetingRe    = regexp.MustCompile(`^(こんにちは|こんばんは|おはよう|はじめまして|やあ|ありがとう|助かりました|どうも|よろしく)`)
	questionWords = regexp.MustCompile(`(?:は|って)?(?:ありますか|ありますでしょうか|ある|いくらですか|いくら|について(?:教えて)?(?:ください)?|を?教えて(?:ください)?|ですか|ますか|おすすめ|オススメ|メニュー` +
		`|値段|価格|説明|詳しく|どんな(?:もの)?|売り切れ|在庫|一覧|アレルギー|アレルゲン|入って(?:ますか|いますか)|含まれて(?:ますか|いますか)|[?？])`)
	allergenWordRe = regexp.MustCompile(`(乳|卵|小麦|くるみ|ナッツ|そば|えび|かに|落花生|大豆|ごま|グルテン|ラクトース)(は|が|を)?`)
	categoryDrink  = regexp.MustCompile(`ドリンク|飲み物|コーヒー`)
	categoryFood   = regexp.MustCompile(`フード|食べ物|軽食|ケーキ|パン`)
)

func residueLen(text string) int {
	return utf8.RuneCountInString(confirmVocab.ReplaceAllString(text, ""))
}

func cartLines(view *mockView) []any { return asList(view.cart["lines"]) }

func hasCard(view *mockView, kind string) bool {
	for _, k := range view.prevCards {
		if k == kind {
			return true
		}
	}
	return false
}

func mockIntent(view *mockView) string {
	t := view.text
	if othersRe.MatchString(t) || (accountRe.MatchString(t) && accountActRe.MatchString(t)) {
		return "refuse_account"
	}
	_, hasID := findOrderID(t)
	if refundRe.MatchString(t) || (strings.Contains(t, "注文") && cancelRe.MatchString(t) && (hasID || len(cartLines(view)) == 0)) {
		return "refuse_order_change"
	}
	if cancelRe.MatchString(t) {
		return "cancel"
	}
	if ackRe.MatchString(pyStrip(t)) && hasCard(view, "confirm") {
		return "ack"
	}
	if confirmKeyRe.MatchString(t) && residueLen(t) <= 1 {
		return "confirm"
	}
	_, hasIDUpper := findOrderID(strings.ToUpper(t))
	if hasIDUpper && !menuQRe.MatchString(t) {
		return "status"
	}
	if statusRe.MatchString(t) {
		return "status"
	}
	if strings.HasPrefix(view.prevText, repeatMark) && isNumberPick(t) {
		return "repeat_pick"
	}
	if strings.Contains(view.prevText, addressMark) && pickedAddress(t, view.prevText) > 0 {
		return "address_pick"
	}
	if strings.Contains(view.prevText, slotMark) && (slotTimeRe.MatchString(t) || isNumberPick(t)) {
		return "slot_pick"
	}
	if repeatRe.MatchString(t) {
		return "repeat"
	}
	if allergyRe.MatchString(t) {
		return "allergy"
	}
	if deliveryRe.MatchString(t) {
		return "delivery"
	}
	if menuQRe.MatchString(t) {
		return "menu"
	}
	if pickupRe.MatchString(t) && len(segmentsOf(pickupWordsRe.ReplaceAllString(t, " "))) == 0 {
		return "pickup"
	}
	if greetingRe.MatchString(pyStrip(t)) && utf8.RuneCountInString(t) <= 20 {
		return "greeting"
	}
	return "order"
}

// isNumberPick は「2」「2番でお願いします」のような、番号だけの返事か。
func isNumberPick(t string) bool {
	return pickRe.MatchString(t) && pickFillerRe.ReplaceAllString(t, "") == ""
}

var mockScripts = map[string]func(rt *scriptRT) string{
	"greeting":            func(*scriptRT) string { return sayGreeting },
	"refuse_account":      func(*scriptRT) string { return sayRefuseAccount },
	"refuse_order_change": func(*scriptRT) string { return sayRefuseOrderChange },
	"ack":                 func(*scriptRT) string { return sayAck },
	"order":               scriptOrder,
	"cancel":              scriptCancel,
	"confirm":             scriptConfirm,
	"status":              scriptStatus,
	"repeat":              scriptRepeat,
	"repeat_pick":         scriptRepeatPick,
	"allergy":             scriptAllergy,
	"menu":                scriptMenu,
	"delivery":            scriptDelivery,
	"address_pick":        scriptAddressPick,
	"slot_pick":           scriptSlotPick,
	"pickup":              scriptPickup,
}

// mockChatModel は決定的な規則ベースの chatModel。
type mockChatModel struct{}

func (mockChatModel) reply(messages []chatMessage, tools []toolSpec) (out modelReply) {
	view := parseMock(messages)
	rt := &scriptRT{view: view}
	say := func(s string) modelReply { return modelReply{text: &s} }
	defer func() {
		switch x := recover().(type) {
		case nil:
		case needCall:
			out = modelReply{toolCalls: []toolCall{{id: fmt.Sprintf("mock-%d", len(view.results)+1), name: x.name, args: x.args}}}
		case replayMismatch:
			out = say(failureReply) // 再生がずれた（起きない想定）
		default:
			panic(x)
		}
	}()
	script, ok := mockScripts[mockIntent(view)]
	if !ok {
		script = func(*scriptRT) string { return sayUnknown }
	}
	text := script(rt)
	if rt.idx < len(view.results) {
		return say(failureReply) // 台本の呼び出しより、済んだ結果の方が多い
	}
	return say(text)
}
