-- アプリ（API・worker）が使う DB ロール shop_order_app を作る。台帳（stock_movements・order_events・loyalty_ledger）は、読むことと足すことだけを許す。
-- 0002 のトリガーは、台帳の UPDATE・DELETE を止めるが、表の所有者で接続していると、トリガーを外す・設定で DELETE を通す・表ごと空にする、ができる。
-- アプリを所有者でないロールで動かして、アプリの不具合や SQL の混入からは、台帳を書き換えられないようにする。
--   - ログインはできないロール（パスワードを持たない）。接続したユーザーが、このロールに切り替わって使う（環境変数 DB_ROLE。backend/pydb.go の openAppPool）。
--     限界: 切り替えた接続は、SET ROLE で元のユーザーに戻れる。本番では、所有者とは別のログインユーザーを作り、このロールだけを付ける（docs/data-model.md「DB のロール」）。
--   - マイグレーション・seed・分析の集計（analytics-build）は、これまでどおり所有者で動かす。
--   - 表を足すマイグレーションは、このロールへの GRANT も書く（既定では何も許されない。足し忘れは TestAppRoleCanReachEveryTable が見つける）。
-- 前提: 流すユーザーに CREATEROLE が要る（Compose の shoporder はスーパーユーザー）。ロールはサーバー全体で 1 つなので、別の DB で作ってあれば、そのまま使う。
-- ロック: 権限だけを変える（表の中身・定義には触れない）。個人情報: 無い。
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shop_order_app') THEN
    CREATE ROLE shop_order_app NOLOGIN;
  END IF;
END;
$$;
GRANT shop_order_app TO CURRENT_USER;

GRANT USAGE ON SCHEMA public, analytics TO shop_order_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO shop_order_app;
REVOKE UPDATE, DELETE ON stock_movements, order_events, loyalty_ledger FROM shop_order_app;
-- マイグレーションの記録は、実行器だけが使う
REVOKE ALL ON schema_migrations FROM shop_order_app;

-- 分析は読むだけ（作るのは analytics-build）。仮名 ID と顧客の対応（customer_pseudonyms）は、API は読まない（0006）
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO shop_order_app;
REVOKE ALL ON analytics.customer_pseudonyms FROM shop_order_app;
