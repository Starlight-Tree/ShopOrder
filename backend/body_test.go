package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// 入れ子が深すぎる本文は、旧 Python（RecursionError → 400）と同じ固定のエラーにする。上限が無いと、走査の再帰で、1 件が大量のスタックを使う
// （本文が大きければ、あふれてプロセスごと落ちる。panic ではないので、recover では救えない）。上限までの本文の結果は、上限の有無で変わらない。
func TestReadJSONBodyLimitsNesting(t *testing.T) {
	const tooDeep = "There was an error parsing the body"
	nested := func(open, close string, n int) string {
		return strings.Repeat(open, n) + "1" + strings.Repeat(close, n)
	}
	for _, c := range []struct { // どれも、本文の大きさの上限（bodyMaxBytes）に収まる
		name, body string
		status     int
		detail     string
	}{
		{"上限ちょうどの配列", nested("[", "]", 10000), 0, ""},
		{"上限ちょうどのオブジェクト", nested(`{"a":`, "}", 10000), 0, ""},
		{"並んだ配列は、深さに数えない", "[" + strings.Repeat("[],", 20000) + "[]]", 0, ""},
		{"上限までの構文の誤り", strings.Repeat("[", 10000), http.StatusUnprocessableEntity, "Unprocessable Entity"},
		{"上限を超えた配列", nested("[", "]", 10001), http.StatusBadRequest, tooDeep},
		{"上限を超えたオブジェクト", nested(`{"a":`, "}", 10001), http.StatusBadRequest, tooDeep},
		{"閉じない配列 3 万段", strings.Repeat("[", 30_000), http.StatusBadRequest, tooDeep},
		{"閉じないオブジェクト 1.3 万段", strings.Repeat(`{"a":`, 13_000), http.StatusBadRequest, tooDeep},
	} {
		req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(c.body))
		req.Header.Set("Content-Type", "application/json")
		_, e := readJSONBody(req)
		status, detail := 0, ""
		if e != nil {
			status, detail = e.status, e.detail
		}
		if status != c.status || detail != c.detail {
			t.Errorf("%s: %d %q（期待 %d %q）", c.name, status, detail, c.status, c.detail)
		}
	}
}

// 本文は認証より先に読むので、ログインの要らない経路でも、認証が要る経路（トークンの有無によらない）でも、本文の誤りは同じ応答になる。DB には触れない。
func TestBodyErrorsAreTheSameBeforeAndAfterAuth(t *testing.T) {
	srv := newServer(func(string, ...any) {})
	const tooLarge = `{"detail":{"code":"body_too_large","message":"送る内容が大きすぎます。"}}`
	const tooDeep = `{"detail":"There was an error parsing the body"}`
	for _, c := range []struct{ name, method, path, token string }{
		{"ログイン（認証なし）", "POST", "/api/staff/login", ""},
		{"スタッフの操作（トークンなし）", "POST", "/api/staff/orders/K7M2Q9XD/transition", ""},
		{"スタッフの操作（トークンつき）", "POST", "/api/staff/orders/K7M2Q9XD/transition", "Bearer x"},
		{"顧客のカート", "PUT", "/api/cart", ""},
	} {
		send := func(body string) (int, string) {
			req := httptest.NewRequest(c.method, c.path, strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			if c.token != "" {
				req.Header.Set("Authorization", c.token)
			}
			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)
			return rec.Code, rec.Body.String()
		}
		if code, b := send("{}" + strings.Repeat(" ", bodyMaxBytes)); code != http.StatusRequestEntityTooLarge || b != tooLarge {
			t.Errorf("%s: 大きすぎる本文が %d %.200s", c.name, code, b)
		}
		if code, b := send(strings.Repeat("[", 30_000)); code != http.StatusBadRequest || b != tooDeep {
			t.Errorf("%s: 深すぎる本文が %d %.200s", c.name, code, b)
		}
	}
}
