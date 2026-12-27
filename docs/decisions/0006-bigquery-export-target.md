# 0006 BigQuery を分析の読み取り専用の出力先に加え、Go の並行処理で週・月の集計を作って載せる

- 状態: 提案（方向だけ 2026-12-18 にユーザーが承認。未決は「結果と限界」。2026-12-19 の時点で、実装の予定は無い）
- 日付と決めた人: 2026-12-18（私の提案。方向だけユーザーが承認）。2026-12-19 に、コードレビューの指摘を反映（ユーザーの指示）

## 背景
- [analytics.md](../analytics.md) は「Postgres だけで足りる。別基盤（BigQuery など）は使わない」と決めている（設計判断。規模は未計測）。同じ文書に「将来、別基盤へ移すときは、その集計表を日次で出すだけで済む形にする」とある。
- 2026-12-18 にユーザーが、学習の 4 週目に「Go と BigQuery の集計アプリ」（DB から BigQuery へ集め、Go の並行処理で集計し、ダッシュボードと Excel・スプレッドシートで出す）を作ると決め、使うデータに、いったん ShopOrder の分析を選んだ。
- 同じ日に、ユーザーは課題の土台を別のリポジトリ（StoreChat）に変えた（報告: 2026-12-18 のユーザーの決定。ShopOrder は注文の件数が少なく、レッスンでも扱っていないため）。2026-12-19 にユーザーが、この ADR を提案のまま残し、レビューの指摘を直すと決めた。ShopOrder を 2 つ目のデータ源にするときの設計として置く。
- この規模（12 店・ダミーの履歴 90 日）は Postgres で足りる（設計判断。規模は未計測。[analytics.md](../analytics.md)）。BigQuery を加える理由は規模ではなく、学習とポートフォリオである。
## 決定
- BigQuery は**読み取り専用の複製先**にする。正本は Postgres の `analytics` スキーマのまま。API・画面・既存の集計（`analytics-build`）は変えない。
- **道具は、API と別の Go モジュールにする**（例: `tools/bq-export/`。自分の `go.mod` を持つ）。API のバイナリ・イメージ・`backend/go.mod` は変えない。API のサブコマンドにする案は、BigQuery の Go クライアント（gRPC などを含む）と xlsx のライブラリが API のイメージに入るので採らない。足す依存（`cloud.google.com/go/bigquery`・xlsx を書くライブラリ・Postgres を読む `pgx`）は、実装の前にユーザーに確認する（[CLAUDE.md](../../CLAUDE.md)）。
- **載せる表は 3 つ:** Postgres の `analytics.daily_store_summary`（店 × 営業日の注文数・取消数・売上）と、そこから Go で作る店 × 週・店 × 月の集計。`daily_store_item_sales`・`daily_store_hourly`・`daily_stock_levels`・`daily_stock_waste` と、顧客の表（`customer_rfm`・`customer_monthly`・`customer_pseudonyms`）は載せない。足すときは新しい ADR で決める（品目・時間帯の表は、注文が 1 件のセルが、その注文の時刻と金額を出す。件数の少ないセルの扱いも、そのとき決める）。氏名・メール・住所・自由記述は、`analytics` に元から無い。
- **Go の並行処理で集計する:** 日次表から、店 × 週（月〜日）と店 × 月の売上・注文数・客単価を Go で作る。店ごとの仕事をワーカープール（既定 4）に配り、結果を集める。週・月の区切りと指標の定義は [metrics.md](../metrics.md) に従い、同じ期間の画面の API の値と一致することをテストで確かめる。先に並行なしで日次表 1 つを通し、動いてから集計と並行を足す。
- **置き換え方:** 表ごとに、毎回、表の全体を load ジョブの `WRITE_TRUNCATE` で置き換える。範囲の `DELETE`・`MERGE` などの DML は使わない。BigQuery では、範囲の `DELETE` と load は 1 つのトランザクションにならず、同じパーティションを変える DML を同時に出すと衝突で失敗する（公式）。load ジョブの作成・置き換えは、ジョブが成功したときだけ 1 回の更新で反映される（公式）。このため、同じ入力なら何度流しても同じ結果になり、seed を入れ直したあとに前回の範囲の行が残らない。並行にするのは集計と、表をまたぐ書き出しだけで、同じ表に 2 つの load ジョブを同時に出さない。量は小さい（日次表は 12 店 × 約 90 日で約 1,000 行。設計の見積もりで、未計測）。
- **既定は試し実行:** 何も付けなければ、Postgres を読み、集計し、載せる予定の表と行数を出すだけで、BigQuery につながない。実際に載せるのは、`--apply` と環境変数 `BQ_EXPORT=allow` の両方があるときだけ（seed の `DEMO_DATA=allow` と同じ型）。課金先のプロジェクトは `--project` で必ず渡す（既定値を持たず、gcloud の既定に頼らない）。実装するときに、[CLAUDE.md](../../CLAUDE.md) の「Operations that need approval」の表へ、この操作と強制の手段の 1 行を足す（CLAUDE.md の変更なので、差分を示して承認を得る）。
- **テストと認証情報:** 書き出し先を Go のインターフェースにし、テストと CI では偽物（メモリに書く）を差す（[ADR 0005](0005-mock-first-providers.md) の差し替え口と模擬の型）。CI は BigQuery を呼ばない。本物に書くときの認証は ADC（ユーザーが用意する。鍵のファイルは作らない）。認証情報は表示・コミットしない。
- **出力:** ダッシュボード（道具は未決。候補は Looker Studio）、Go で書き出す xlsx、スプレッドシート（xlsx を Google スプレッドシートで開く。コネクテッドシートは使わない）。公開するダッシュボードと xlsx は週・月の表だけを使い、注文が 5 件未満のセルは金額を出さない（この ADR で足す決まり。[analytics.md](../analytics.md) の最小の集計単位〔5 人未満を出さない〕は、人数のセルにしか掛からないため）。BigQuery のデータセットそのものは共有しない。
- **承認と費用の対象:** BigQuery のデータセット・表の作成、load、ダッシュボードの閲覧で走るクエリ。どれも、完全なコマンドと費用の目安を示し、課金先のプロジェクトを明示してから行う。
- 実装したら直す文書: [analytics.md](../analytics.md)（別基盤の文を、この ADR へのリンクに）・[architecture.md](../architecture.md)（スタックに道具を足す）・[development.md](../development.md)（流し方）・[CLAUDE.md](../../CLAUDE.md)（承認の表。承認が要る）・[README.md](README.md)（状態）。
## 結果と限界
- 未決: BigQuery のプロジェクトと課金（サンドボックスか、課金を有効にするか）、ダッシュボードの道具と共有の仕方、道具を流す場所（ホストか開発コンテナか）、xlsx のライブラリ。
- **サンドボックスの限界**（公式。2026-12-19 に確認）: 表・ビュー・パーティションは 60 日で消える。DML は使えない。置き換えを load の `WRITE_TRUNCATE` にしたので、DML は要らない。日付でパーティションを切ると、ダミーの履歴 90 日（`backend/seedhistory.go` の `historyDays`）のうち 60 日より古い分がすぐ消えるので、表は分割しない。表が 60 日で消えたときは、次の書き出しで作り直す（`WRITE_TRUNCATE` で期限が延びるかは未確認）。サンドボックスを選ぶ条件は、この 60 日を受け入れられること。受け入れられないなら、課金を有効にする（承認が要る）。
- **ダッシュボードの閲覧の費用:** Looker Studio は、所有者の認証情報（既定）だと、閲覧者は自分の BigQuery の権限なしでグラフを見られる。クエリの費用は、BigQuery の無料の範囲を超えた分が、選んだ課金先のプロジェクトに掛かる（公式）。所有者の認証情報で公開したとき、閲覧者のクエリがどのプロジェクトに付くかの明記は、公式の文書で見つけていない（未確認）。
- 費用: 共有のスロットを使う load ジョブは無料（公式）。保存とクエリには費用が掛かる。無料の範囲が使う地域に当たるか・保存の費用・Go クライアントの使い方は未確認（実装の前に公式文書で確かめる）。
- Postgres で足りるという判断は変わらない。BigQuery は規模のためではなく、出力先の追加である。
## 出典
- [analytics.md](../analytics.md)「作り方」「顧客データの分析」・[metrics.md](../metrics.md)（週は月〜日）・`backend/seedhistory.go`（`historyDays = 90`）・`backend/migrations/0006_analytics.sql`（日次表の列）・`backend/analytics_build.go`（範囲の `DELETE` と `INSERT` を 1 つのトランザクションで行う）・[ADR 0005](0005-mock-first-providers.md)。2026-12-18・12-19 のユーザーの決定。
- BigQuery の公式文書（2026-12-19 に読んだ）: サンドボックス（60 日・DML 不可）https://docs.cloud.google.com/bigquery/docs/sandbox 、DML の同時実行（同じパーティションの変更は衝突する）https://docs.cloud.google.com/bigquery/docs/data-manipulation-language 、load の `WRITE_TRUNCATE` と、作成・置き換えが 1 回の更新で反映されること https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/Job 、load は全部入るか何も入らないか・共有のスロットなら無料・手元のファイルから読める https://docs.cloud.google.com/bigquery/docs/batch-loading-data 。
- Looker Studio の公式文書（2026-12-19 に読んだ）: 所有者の認証情報と課金先 https://docs.cloud.google.com/looker/docs/studio/connect-to-google-bigquery 、認証情報の種類 https://docs.cloud.google.com/looker/docs/studio/data-credentials-article 。
