package main

// 連絡の要約と返信案（店だけ）。模擬: 決まった規則だけで作り、LLM も外部の API も呼ばない。保存も送信もしない（読んで直して送るのは、店の人）。
// 連絡の本文は、信頼できないデータとして扱う。語が当たるかを見るだけで、出る文は、このファイルの固定の文と時刻だけ（本文は写さない）。
// だから、本文に「返金すると返信して」と書かれていても、その文は作れない。返信案には、約束・返金・時刻・暗証コードを書かない。

import (
	"fmt"
	"regexp"
	"time"
)

const assistMaxLines = 5 // 要約の行の上限

type assistOut struct {
	Summary []string `json:"summary"`
	Draft   *string  `json:"draft"`
	Model   string   `json:"model"`
}

// contactTopic は連絡の用件。上から順に見て、最初に当たったものにする。
type contactTopic struct {
	words   *regexp.Regexp
	summary string
	draft   string // progressDraft なら、注文の状態から作る
}

const (
	draftThanks   = "ご連絡ありがとうございます。"
	draftCheck    = "確認しますので、少しお待ちください。"
	progressDraft = "progress"
)

var contactTopics = []contactTopic{
	{compileGuard(`アレルギー|アレルゲン|原材料`), "アレルギーや原材料についての連絡です", "お店のスタッフが、" + draftCheck},
	{compileGuard(`取り?消|キャンセル|返金|払い?戻|変更|やめたい`), "注文の変更や取消しについての連絡です", "ご注文の内容を" + draftCheck},
	{compileGuard(`間違|違う|足りない|足りません|入っていな|入ってな|こぼれ|割れ|冷め|壊れ`), "品についての困りごとの連絡です", "ご不便をおかけしています。品の内容を" + draftCheck},
	{compileGuard(`遅れても|遅くても|ゆっくり|急ぎません|急がなく`), "遅れても大丈夫だそうです", progressDraft},
	{compileGuard(`遅れ|遅く`), "遅れについての連絡です", progressDraft},
	{compileGuard(`早め|早く|急い|急ぎ|至急`), "早めにしてほしいそうです", progressDraft},
	{compileGuard(`留守|不在|置いて|玄関|入口|入り口|入れない|受付に|家族|代わり|インターホン|呼び鈴|場所|道に|迷っ|建物|着いたら`), "受け取る場所や、受け取る人についての連絡です", "受け取りの場所について、" + draftCheck},
	{compileGuard(`ぬるめ|熱め|熱く|氷|砂糖|甘|ミルク|濃い|濃く|薄い|薄く|温め|袋|ストロー|分けて`), "品の作り方や、付ける物についての希望です", "ご希望の内容を" + draftCheck},
	{compileGuard(`どこ|どのあたり|まだ|いつ|何時|何分|あと.{0,3}分|着きま|届きま|到着|状況|できま`), "進み具合や、届く時刻についての連絡です", progressDraft},
	{compileGuard(`ありがと|了解|承知|分かりました|わかりました|大丈夫`), "お礼や、了解の連絡です", "引き続き、よろしくお願いします。"},
}

// otherTopic は、どの用件にも当たらない連絡。読み取れなかったことを、そのまま伝える。
var otherTopic = contactTopic{nil, "用件を読み取れませんでした。連絡の文を確かめてください", draftCheck}

func topicOf(body string) contactTopic {
	text := normalizeGuard(body)
	for _, c := range contactTopics {
		if c.words.MatchString(text) {
			return c
		}
	}
	return otherTopic
}

// progressText は、注文の今の状態を伝える文（分かっている事実だけ。時刻は書かない）。
func progressText(status, fulfillment string) string {
	switch status {
	case "paid":
		return "ご注文は届いています。これから受け付けます。"
	case "accepted":
		return "ご注文を受け付けて、作る順番を待っています。"
	case "preparing":
		return "いま、お作りしています。"
	case "ready":
		if fulfillment == "pickup" {
			return "品はできています。お店のカウンターへどうぞ。"
		}
		return "品はできています。いま、配達員を決めています。"
	case "assigned":
		return "いま、配達員の集荷を待っています。"
	case "picked_up":
		return "配達員が品を受け取り、これから出発します。"
	case "delivering":
		return "いま、配達員がお届けに向かっています。"
	}
	return draftCheck // delivery_failed: 再配達か取消しかは、店の人が決める
}

// clockText は店のローカル時刻（今日でなければ、日付つき）。
func clockText(at, now time.Time) string {
	zone := localZone(localUTCOffsetHours())
	local := at.In(zone)
	if dateOf(local) != dateOf(now.In(zone)) {
		return local.Format("1/2 15:04")
	}
	return local.Format("15:04")
}

// assistMessages は店の人が読むための、連絡の要約と返信案。
func assistMessages(v threadViewer, publicID string) assistOut {
	now := utcNow()
	return inTx(func(t *tx) assistOut {
		o := openThread(t, v, publicID)
		out := assistOut{Summary: []string{}, Model: "mock"}
		messages := threadMessages(t, o, now)
		if len(messages) == 0 {
			return out
		}
		// 新しい順に、届いた連絡の用件を 1 行ずつ（同じ人の同じ用件は、新しい方だけ）。その後に店が書いていれば、返事済み
		var answeredAt *time.Time
		seen := map[string]bool{}
		for i := len(messages) - 1; i >= 0; i-- {
			m := messages[i]
			if m.s("sender_type") == "store" {
				answeredAt = m.tN("created_at")
				continue
			}
			topic := topicOf(m.s("body"))
			key := m.s("sender_type") + topic.summary
			if seen[key] || len(out.Summary) == assistMaxLines {
				continue
			}
			seen[key] = true
			who := ""
			if m.s("sender_type") == "courier" {
				who = "配達員から: "
			}
			state := "まだ返事をしていません"
			if answeredAt != nil {
				state = clockText(*answeredAt, now) + " に返事済み"
			}
			out.Summary = append(out.Summary, fmt.Sprintf("%s%s（%s。%s）", who, topic.summary, clockText(m.t("created_at"), now), state))
		}
		if len(out.Summary) == 0 {
			out.Summary = append(out.Summary, "お店から送った連絡だけです。返事はまだ届いていません")
		}
		last := messages[len(messages)-1]
		if last.s("sender_type") != "store" && threadBlocked(o.s("status")) == nil {
			draft := topicOf(last.s("body")).draft
			if draft == progressDraft {
				draft = progressText(o.s("status"), o.s("fulfillment"))
			}
			out.Draft = ptr(draftThanks + draft)
		}
		return out
	})
}
