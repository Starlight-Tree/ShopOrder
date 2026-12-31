package main

// 問い合わせとメニューの品名の照合（chat_tools.go の続き）。

import (
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// aliases は検索の別名（名前の一部として含まれない呼び方だけ。世界観の資料にある略称。docs/world.md）。
var aliases = map[string][]string{"oasis-blend": {"OB"}}

// matchKey は照合用の正規化: NFKC・小文字・カナをひらがなへ・空白と記号を除く。
func matchKey(text string) string {
	normalized := folder.String(norm.NFKC.String(text))
	return kataToHira(strings.Map(func(r rune) rune {
		if isZPSCM(r) {
			return -1
		}
		return r
	}, normalized))
}

var parenSupplement = regexp.MustCompile(`[（(].*?[）)]`)

func nameKeys(item menuItemOut) []string {
	base := parenSupplement.ReplaceAllString(item.Name, "")
	var keys []string
	if k := matchKey(base); k != "" {
		keys = append(keys, k)
	}
	for _, a := range aliases[item.Code] {
		if k := matchKey(a); k != "" {
			keys = append(keys, k)
		}
	}
	return keys
}

type matched struct {
	item  menuItemOut
	match string
}

// matchItems は問い合わせに合う品を、(品, "name" | "partial" | "all") で返す。
//
//	① 品名（または別名）が、問い合わせの中に入っている → "name"。別の合う名前の一部でしかないもの（オアシスブレンド ⊂ オアシスブレンドの豆）は外す。
//	② なければ、問い合わせ（2 文字以上）が品名の中に入っている → "partial"。③ 空の問い合わせは、全部（"all"）。
func matchItems(items []menuItemOut, query string) []matched {
	q := matchKey(query)
	if q == "" {
		out := make([]matched, len(items))
		for i, it := range items {
			out[i] = matched{it, "all"}
		}
		return out
	}
	type hit struct {
		item menuItemOut
		key  string
	}
	var named []hit
	for _, it := range items {
		best := ""
		for _, k := range nameKeys(it) {
			if strings.Contains(q, k) && utf8.RuneCountInString(k) > utf8.RuneCountInString(best) {
				best = k
			}
		}
		if best != "" {
			named = append(named, hit{it, best})
		}
	}
	if len(named) > 0 {
		var out []matched
		for _, h := range named {
			dominated := false
			for _, o := range named {
				if h.key != o.key && strings.Contains(o.key, h.key) {
					dominated = true
					break
				}
			}
			if !dominated {
				out = append(out, matched{h.item, "name"})
			}
		}
		return out
	}
	if utf8.RuneCountInString(q) >= 2 {
		var out []matched
		for _, it := range items {
			for _, k := range nameKeys(it) {
				if strings.Contains(k, q) {
					out = append(out, matched{it, "partial"})
					break
				}
			}
		}
		return out
	}
	return nil
}
