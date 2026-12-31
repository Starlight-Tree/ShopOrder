package main

// チャットのツールの引数の検査（chat_tools.go の続き）。

import (
	"encoding/json"
	"regexp"
	"sort"
	"unicode/utf8"
)

// ---- 引数の検査（厳密な型。未知の項目は禁止）----

// strictInt は厳密な整数（真偽値・小数・文字列は受けない）。
func strictInt(v any) (int, bool) {
	switch x := v.(type) {
	case int:
		return x, true
	case int64:
		return int(x), true
	case json.Number:
		n, err := x.Int64()
		return int(n), err == nil
	}
	return 0, false
}

type argSpec struct {
	obj    map[string]any
	fields map[string]bool // 誤りのあった項目（最上位の名前）
	seen   map[string]bool
}

func newArgSpec(args any) *argSpec {
	if om, isOrdered := args.(omap); isOrdered {
		args = om.toMap()
	}
	obj, ok := args.(map[string]any)
	if !ok {
		obj = map[string]any{"_": args}
	}
	return &argSpec{obj: obj, fields: map[string]bool{}, seen: map[string]bool{}}
}

func (a *argSpec) bad(name string) { a.fields[name] = true }

func (a *argSpec) get(name string) (any, bool) {
	a.seen[name] = true
	v, ok := a.obj[name]
	return v, ok
}

func (a *argSpec) intField(name string, required bool, def int, ge, le int, nullable bool) (val int, isNull bool) {
	v, ok := a.get(name)
	if !ok {
		if required {
			a.bad(name)
		}
		if nullable {
			return 0, true
		}
		return def, false
	}
	if v == nil && nullable {
		return 0, true
	}
	n, ok := strictInt(v)
	if !ok || n < ge || (le != 0 && n > le) {
		a.bad(name)
		return 0, false
	}
	return n, false
}

func (a *argSpec) strField(name string, required bool, def string, min, max int, pattern *regexp.Regexp) string {
	v, ok := a.get(name)
	if !ok {
		if required {
			a.bad(name)
		}
		return def
	}
	s, ok := v.(string)
	if !ok {
		a.bad(name)
		return ""
	}
	n := utf8.RuneCountInString(s)
	if (min > 0 && n < min) || (max > 0 && n > max) || (pattern != nil && !pattern.MatchString(s)) {
		a.bad(name)
		return ""
	}
	return s
}

// finish は未知の項目を誤りにして、誤りのあった項目の名前（英字と _ だけ・32 文字まで・並べ替え済み・8 件まで）を返す。
func (a *argSpec) finish() []string {
	for k := range a.obj {
		if !a.seen[k] {
			a.bad(k)
		}
	}
	return fieldNames(a.fields)
}

var fieldNameRe = regexp.MustCompile(`^[A-Za-z_]{1,32}$`)

func fieldNames(set map[string]bool) []string {
	var out []string
	for f := range set {
		if fieldNameRe.MatchString(f) {
			out = append(out, f)
		}
	}
	sort.Strings(out)
	if len(out) > 8 {
		out = out[:8]
	}
	return out
}

type searchMenuArgs struct {
	query         string
	category      *string
	availableOnly bool
}

type getItemArgs struct{ itemID int }
type setCartItemArgs struct{ variantID, qty int }
type setFulfillmentArgs struct {
	kind              string
	addressID, slotID *int
}
type checkSlotsArgs struct{ date string }
type listMyOrdersArgs struct{ limit int }
type getOrderStatusArgs struct{ orderID string }

var (
	isoDatePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	orderIDPattern = regexp.MustCompile(`^[A-Za-z0-9]+$`)
)

func parseSearchMenuArgs(args any) (any, []string) {
	a := newArgSpec(args)
	out := searchMenuArgs{}
	out.query = a.strField("query", false, "", 0, 100, nil)
	if v, ok := a.get("filters"); ok {
		f, isMap := v.(map[string]any)
		if !isMap {
			a.bad("filters")
		} else {
			for k, fv := range f {
				switch k {
				case "category":
					if fv != nil {
						s, isStr := fv.(string)
						if !isStr || (s != "drink" && s != "food" && s != "beans") {
							a.bad("filters")
						} else {
							out.category = &s
						}
					}
				case "available_only":
					if b, isBool := fv.(bool); isBool {
						out.availableOnly = b
					} else {
						a.bad("filters")
					}
				default:
					a.bad("filters")
				}
			}
		}
	}
	return out, a.finish()
}

func parseGetItemArgs(args any) (any, []string) {
	a := newArgSpec(args)
	id, _ := a.intField("item_id", true, 0, 1, 0, false)
	return getItemArgs{id}, a.finish()
}

func parseNoArgs(args any) (any, []string) {
	a := newArgSpec(args)
	return nil, a.finish()
}

func parseSetCartItemArgs(args any) (any, []string) {
	a := newArgSpec(args)
	v, _ := a.intField("variant_id", true, 0, 1, 0, false)
	q, _ := a.intField("qty", true, 0, 0, maxQty, false)
	return setCartItemArgs{v, q}, a.finish()
}

func parseSetFulfillmentArgs(args any) (any, []string) {
	a := newArgSpec(args)
	out := setFulfillmentArgs{}
	if v, ok := a.get("kind"); !ok {
		a.bad("kind")
	} else if s, isStr := v.(string); !isStr || (s != "pickup" && s != "delivery") {
		a.bad("kind")
	} else {
		out.kind = s
	}
	if n, isNull := a.intField("address_id", false, 0, 1, 0, true); !isNull {
		out.addressID = &n
	}
	if n, isNull := a.intField("slot_id", false, 0, 1, 0, true); !isNull {
		out.slotID = &n
	}
	return out, a.finish()
}

func parseCheckSlotsArgs(args any) (any, []string) {
	a := newArgSpec(args)
	d := a.strField("date", true, "", 0, 0, isoDatePattern)
	if d != "" {
		if _, ok := parseDate(d); !ok {
			a.bad("date")
		}
	}
	return checkSlotsArgs{d}, a.finish()
}

func parseListMyOrdersArgs(args any) (any, []string) {
	a := newArgSpec(args)
	n, _ := a.intField("limit", false, 3, 1, ordersMax, false)
	return listMyOrdersArgs{n}, a.finish()
}

func parseGetOrderStatusArgs(args any) (any, []string) {
	a := newArgSpec(args)
	id := a.strField("order_id", true, "", 1, 16, orderIDPattern)
	return getOrderStatusArgs{id}, a.finish()
}
