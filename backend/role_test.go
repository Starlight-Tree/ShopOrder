package main

// DB ロールの分離（0012。shop_order_app）の検査。アプリのふだんの動きがこのロールで足りることは、ほかの DB のテストが示す（newTestDB は、このロールで接続する）。

import (
	"slices"
	"testing"
)

// ledgerTables は追記のみの表（台帳・注文の履歴・顧客を見た操作履歴）。
var ledgerTables = []string{"customer_view_log", "loyalty_ledger", "order_events", "stock_movements"}

// sqlState は sql を 1 つのトランザクションで流し、失敗したときの SQLSTATE を返す（通れば空）。
func sqlState(sqls ...string) (state string) {
	defer func() {
		if rec := recover(); rec != nil {
			state = pgCode(rec)
			if state == "" {
				panic(rec)
			}
		}
	}()
	withTx(func(tx *tx) {
		for _, q := range sqls {
			tx.exec(q)
		}
	})
	return ""
}

func TestAppRoleCannotChangeTheLedger(t *testing.T) {
	newTestDB(t)
	const denied = "42501" // insufficient_privilege
	column := map[string]string{"customer_view_log": "reason", "loyalty_ledger": "points", "order_events": "reason", "stock_movements": "reason"}
	for _, table := range ledgerTables {
		for _, q := range []string{
			"UPDATE " + table + " SET " + column[table] + " = " + column[table],
			"DELETE FROM " + table,
			"TRUNCATE " + table,
			"ALTER TABLE " + table + " DISABLE TRIGGER ALL",
			"DROP TABLE " + table,
		} {
			if got := sqlState("SET LOCAL shop_order.allow_ledger_reset = 'on'", q); got != denied {
				t.Errorf("%s: SQLSTATE %q（%s のはず）", q, got, denied)
			}
			if got := sqlState("RESET ROLE", q); got != denied {
				t.Errorf("RESET ROLE のあとの %s: SQLSTATE %q（%s のはず）", q, got, denied)
			}
		}
	}
	if got := sqlState("SELECT 1 FROM schema_migrations"); got != denied {
		t.Errorf("schema_migrations が読める: %q", got)
	}
}

// 表を足したマイグレーションが、アプリのロールへの GRANT を忘れたら、ここで見つける。台帳は、読むことと足すことだけ。
func TestAppRoleCanReachEveryTable(t *testing.T) {
	newTestDB(t)
	withTx(func(tx *tx) {
		rows := tx.all("SELECT n.nspname AS schema, c.relname AS name, "+
			"array_to_string(ARRAY(SELECT p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p WHERE has_table_privilege($1, c.oid, p)), ',') AS privileges "+
			"FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public', 'analytics') AND c.relkind IN ('r', 'v', 'p', 'm') ORDER BY 1, 2", appRole)
		if len(rows) < 40 {
			t.Fatalf("表が %d しか見つからない", len(rows))
		}
		for _, r := range rows {
			want := "SELECT,INSERT,UPDATE,DELETE"
			switch name := r.s("name"); {
			case name == "schema_migrations" || name == "customer_pseudonyms":
				want = ""
			case r.s("schema") == "analytics":
				want = "SELECT"
			case slices.Contains(ledgerTables, name):
				want = "SELECT,INSERT"
			}
			if got := r.s("privileges"); got != want {
				t.Errorf("%s.%s: %q（%q のはず）", r.s("schema"), r.s("name"), got, want)
			}
		}
	})
}
