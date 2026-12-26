package main

// お知らせと、注文ごとの連絡のルート（docs/api.md）。顧客・店・配達員の 3 つの入口は、同じ形で、だれとして見るかだけが違う。
// 連絡の本文は個人情報。ログに出さない（このファイルは、本文を一切ログに出さない）。

import (
	"net/http"
	"strings"
	"unicode"
)

func (s *server) routesMessages() {
	s.route("/api/notifications", on("GET", s.noticesH(customerNotices)))
	s.route("/api/notifications/read", on("POST", s.readNoticesH(customerNotices)))
	s.route("/api/staff/notifications", on("GET", s.noticesH(storeNotices)))
	s.route("/api/staff/notifications/read", on("POST", s.readNoticesH(storeNotices)))
	s.route("/api/courier/notifications", on("GET", s.noticesH(courierNotices)))
	s.route("/api/courier/notifications/read", on("POST", s.readNoticesH(courierNotices)))

	s.route("/api/orders/{public_id}/messages", on("GET", s.threadH(customerViewer)), on("POST", s.sendMessageH(customerViewer)))
	s.route("/api/staff/orders/{public_id}/messages", on("GET", s.threadH(storeViewer)), on("POST", s.sendMessageH(storeViewer)))
	s.route("/api/staff/orders/{public_id}/messages/assist", on("POST", s.assistH))
	s.route("/api/courier/deliveries/{public_id}/messages", on("GET", s.threadH(courierViewer)), on("POST", s.sendMessageH(courierViewer)))
}

// ---- お知らせ ----

func customerNotices(r *http.Request) recipient { return toCustomer(currentCustomer(r).id) }

func courierNotices(r *http.Request) recipient { return toCourier(courierStaff(r).id) }

// storeNotices は店の宛先。店の決まっていない店長は、?store_id= で選ぶ。
func storeNotices(r *http.Request) recipient {
	staff := orderStaff(r)
	var v validation
	storeID := v.queryStoreID(r)
	v.finish(nil)
	sid := *resolveStore(staff, storeID, true)
	withTx(func(t *tx) { requireStore(t, sid) })
	return toStore(sid)
}

func (s *server) noticesH(inbox func(*http.Request) recipient) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		to := inbox(r)
		writeJSON(w, http.StatusOK, inTx(func(t *tx) noticesOut { return listNotices(t, to) }), nil)
	}
}

func (s *server) readNoticesH(inbox func(*http.Request) recipient) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		b := readBody(r)
		to := inbox(r)
		var v validation
		br := v.object(b)
		upTo := int64(0)
		var publicID *string
		if br != nil {
			upTo, _ = br.intField("up_to_id", intOpts{required: true, ge: i64(0)})
			if id, isNull := br.strField("public_id", strOpts{nullable: true, min: 1, max: 16, safe: true}); !isNull {
				publicID = &id
			}
		}
		v.finish(br)
		writeJSON(w, http.StatusOK, map[string]int{"unread": readNotices(to, upTo, publicID)}, nil)
	}
}

// ---- 連絡 ----

func customerViewer(r *http.Request) threadViewer {
	return threadViewer{side: "customer", id: currentCustomer(r).id}
}

func storeViewer(r *http.Request) threadViewer {
	s := orderStaff(r)
	return threadViewer{side: "store", id: s.id, storeID: s.storeID}
}

func courierViewer(r *http.Request) threadViewer {
	c := courierStaff(r)
	return threadViewer{side: "courier", id: c.id, storeID: c.storeID}
}

func (s *server) threadH(viewer func(*http.Request) threadViewer) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		who := viewer(r)
		var v validation
		id, _ := v.pathString(r, "public_id", 16)
		v.finish(nil)
		writeJSON(w, http.StatusOK, readThread(who, id), nil)
	}
}

func (s *server) sendMessageH(viewer func(*http.Request) threadViewer) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		b := readBody(r)
		who := viewer(r)
		var v validation
		id, _ := v.pathString(r, "public_id", 16)
		br := v.object(b)
		clientID, body := "", ""
		if br != nil {
			clientID = br.uuidField("client_id")
			body = br.contactField("body")
		}
		v.finish(br)
		out, created := sendMessage(who, id, clientID, body)
		status := http.StatusCreated
		if !created {
			status = http.StatusOK
		}
		writeJSON(w, status, out, nil)
	}
}

// contactField は連絡の本文。前後の空白を除いて 1〜200 文字（コードポイント）。改行のほかの制御文字（タブも）は断る。
// 画面のフォームは改行を CRLF で送ることがあるので、数える前に LF にそろえる。
func (br *bodyReader) contactField(name string) string {
	if raw, ok := br.obj[name].(string); ok {
		br.obj[name] = strings.ReplaceAll(raw, "\r\n", "\n")
	}
	s, _ := br.strField(name, strOpts{required: true, strip: true, min: 1, max: contactMaxChars, safe: true})
	if strings.ContainsFunc(s, func(c rune) bool { return c != '\n' && unicode.IsControl(c) }) {
		br.add("value_error", name, "Value error, 使えない文字が含まれています", nil)
	}
	return s
}

func (s *server) assistH(w http.ResponseWriter, r *http.Request) {
	who := storeViewer(r)
	var v validation
	id, _ := v.pathString(r, "public_id", 16)
	v.finish(nil)
	writeJSON(w, http.StatusOK, assistMessages(who, id), nil)
}
