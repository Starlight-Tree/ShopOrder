# 開発

入口は [README.md](../README.md)（クイックスタート。サービスごとのコンテナで動かす）。ここは、開発コンテナでの起動・テスト・マイグレーション・ダミーデータ・名前の決まり。数字と状態は、コードを読んで確かめたもの（実行して確かめたものは、そう書く）。2026-11-21 に書き、Go への置き換え（2026-11-26）とその後の変更に合わせて更新している。

## 開発コンテナ

コードの変更・テスト・コミットと、アプリの起動（`scripts/dev.sh`）は、開発コンテナ（`.devcontainer/`）のセッションで行う。ホストでやるのは、コンテナの作成・再ビルド、バックアップ、`git worktree`、`.devcontainer/` の編集。

アプリ（API・worker・画面）は、開発コンテナの中のプロセスとして動かす。別のコンテナにするのは、DB だけ（決めた日と理由は [architecture.md](architecture.md)「スタック」の「開発環境」）。

構成（Compose プロジェクト `shoporder`）:

| サービス | コンテナ名 | 役割 | 起動 |
|---|---|---|---|
| `dev` | `shoporder-devcontainer` | 開発コンテナ。API（8400）・worker・画面（3400）が、この中のプロセスとして動く | 開発コンテナを開いたとき。アプリは、中で `scripts/dev.sh` |
| `db` | `shoporder-db` | 開発用の Postgres 17（ボリューム `shoporder_pg-data`。外へ出られないネットワーク） | 開発コンテナを開いたとき（`runServices`） |
| `api`・`worker`・`frontend` | `shoporder-<サービス名>` | サービスごとのコンテナで動かす形（README のクイックスタート。画面 3410・API 8410） | ホストで `docker compose up -d --build`。開発では起動しない |

dev は Docker に繋がない（ホストのソケットも、プロキシも渡さない）。Docker の操作は、ホストで行う。

テスト用の DB は、常に動くコンテナにしない。`scripts/with-test-services.sh <コマンド>` が、dev の中で、使い捨ての Postgres 17 をコマンドの間だけ動かし、接続先（`TEST_DATABASE_URL`）をそのコマンドにだけ渡す。

| ボリューム | 中身 |
|---|---|
| `shoporder-claude-config` | Claude Code の設定・認証情報・履歴 |
| `shoporder-dev-node-modules` | `frontend/node_modules` |
| `shoporder-dev-next` | `frontend/.next` |
| `shoporder-playwright-browsers` | E2E の Chromium |

Python 時代の `shoporder-dev-venv` は、Go への置き換えで使わなくなった。

### 初回（ホスト → コンテナ）

1. VS Code の「Reopen in Container」。`initializeCommand` が、ボリューム `shoporder-claude-config`（無ければ）を作る。`db` も、一緒に起動する。
2. ボリュームは空で始まる。コンテナ用の `CLAUDE.md`（先頭に `@shared-rules.md`。JobNavi と同じ形）と、ホストの `settings.json` からホスト専用の項目（Chrome のフック・`mcp__claude-in-chrome__*` の拒否）と `modelSettings` を除いた写しだけを置く（認証情報と `.claude.json` は写さない）。そのあと `~/.claude/bin/sync-shared-rules.sh --apply` で共通ルールを入れ、コンテナの中で Claude Code にログインする（ログインは人が行う）。**置かないと、コンテナの中の Claude に、日本語での応答・承認・バックアップの規則が効かない。**
3. コンテナの中で、1 回だけ: `cd frontend && npm ci`（専用ボリュームに入る。ホストの作業ツリーには書かない）。Go は、開発コンテナの feature が入れる（版は `backend/go.mod`）。
4. コンテナの中で `scripts/dev.sh`（次の項）。

### アプリの起動（コンテナの中）

```bash
scripts/dev.sh watch    # 画面 http://localhost:3400、API の死活確認 http://localhost:8400/health。止めるときは Ctrl+C
```

- API をビルドし、未適用のマイグレーションを流してから、API（8400）・worker・画面（`next dev`。3400）を起動する。どれか 1 つが止まると、残りも止めて終わる。
- ダミーデータ（`seed`）は、DB が空（店が 1 件も無い）のときだけ入れる。データのある DB には流さない（`seed` は、流すたびにスタッフのパスワード・価格・レシピを既定に書き直すため）。入れ直しは、下の「ダミーデータ」。
- ふだんは `watch` を付ける。Go を保存すると、Air（`scripts/air.toml`）がビルドして API と worker を入れ替える。ビルドに失敗したら、前の版で動く。`watch` を付けないときは、Go を直したら起動し直す。マイグレーションを足したときは、どちらも起動し直す。画面は、どちらも保存すると `next dev` が反映する。
- ポートは、開発コンテナの定義（`.devcontainer/docker-compose.yml`）が、ホストの `127.0.0.1` に同じ番号で出す。ホストのブラウザーから `localhost:3400` で開く。
- 設定は、開発コンテナの環境変数で渡す（同じ定義の `dev` の `environment`）。`DATABASE_URL` と、`.env` で変えられる値（`DELIVERY_MOCK_AUTOPILOT` など。ルートの `docker-compose.yml` と同じ名前・同じ既定）が入る。固定の値（`APP_ENV=development`・`AUTH_MODE=dev` など）は、`scripts/dev.sh` がプロセスごとに渡す。ホストの `.env` を変えたら、開発コンテナを作り直す（環境変数は、作り直すまで変わらない）。
- `.env` で変えた値は、開発コンテナの中で流すテストと E2E のプロセスにも届く（テストが自分で消す・上書きするもの以外）。`.env` が空なら、既定のままなので差は出ない。
- 確認: 2026-12-29 に、作り直した開発コンテナの中で `scripts/dev.sh` を起動し、ホストから `curl` で、画面（`http://127.0.0.1:3400/`・`/staff/login`・`/manager/login`）と API（`http://127.0.0.1:8400/health`）が 200 を返すことを確かめた。止まり方は、`scripts/dev.sh` に SIGINT を送ったときと、API だけを止めたときに、3 つとも止まることを確かめた。ブラウザーでの目視と、端末での Ctrl+C は未確認。

### コンテナの中で行う

- `scripts/verify.sh`: DB を使う段は、自分で `scripts/with-test-services.sh` を通る。`go` が無いと、バックエンドの段は「未実行」（終了コード 2）。フロントは、スクラッチのコピーではなく `cd frontend && npm ci` を直接流す。テスト用の Postgres の `docker run` は要らない。`scripts/dev.sh` を動かしたままでも流せる（テストと E2E は、別の DB と別のポート 3401・8401 を使う。2026-12-29 に確かめたのは `backend` と `lint` の段だけで、`frontend`・`e2e` の段を同時に流すことは未確認）。
- マイグレーションの状態の確認・ダミーデータの入れ直し・分析の集計（下の「マイグレーション」「ダミーデータ」）。`cd backend && go run . <サブコマンド>` が、開発用の DB（`DATABASE_URL`）に向く。
- dev は、開発用の DB（ホスト名 `db`・DB 名 `shoporder`）にも届く。テストがこの DB を作り直さない守りは、下の「テスト」（`VERIFY_ALLOW_REMOTE_DB` と `backend/guards.go`）。どちらの許可にも、`db` を足さない。

### ホストで行う

- `.devcontainer/` の編集と、コンテナの再ビルド・再作成（VS Code の Rebuild か、`devcontainer up --workspace-folder . --remove-existing-container`）。
- DB のバックアップ（`docker compose exec` での `pg_dump`。下の「マイグレーション」）と、DB のコンテナのログ（`docker logs shoporder-db`）。
- サービスごとのコンテナでの起動（README のクイックスタート。画面 3410・API 8410）。開発コンテナの `scripts/dev.sh` と同じ `db` を使い、ポートは重ならない（2026-12-29 に確かめたのは `docker compose config -q` が通ることまで。3410・8410 での起動と、同時に動かすことは未確認）。
- **orphan の警告**: ホストで、ルートの `docker-compose.yml` だけを読む `docker compose up` などを流すと、`Found orphan containers (shoporder-devcontainer)` と出る。`dev` は `.devcontainer/docker-compose.yml` の定義で、同じプロジェクト `shoporder` に属すため。**無害で、放置してよい。`--remove-orphans` は付けない**（開発コンテナが消える）。警告だけ消すなら、`COMPOSE_IGNORE_ORPHANS=true` を付けて流す（`.env` に足すなら、ユーザーが行う）。ソースで確認: 2026-11-26 に、`docker compose up -d db` で警告が出ること、この変数を付けると出ないことを実測した。
- `git worktree` の作成・削除。`.git` をホストと共有しているが、ワークツリーの登録は絶対パスを持つ。コンテナの中の `git worktree prune` は、ホストのワークツリーの登録を消す。

### 読み取り専用で重ねたもの（コンテナの再作成のあとに効く）

dev はワークスペース全体を書き込み可で持つが、次は上に重ねてある。

- **読み取り専用（`:ro`）:** `.devcontainer/`・`.git/hooks/`・`.git/config`・`.claude/`（`handoff/` を除く）。変更はホストで行う（コンテナの中では、`git config`・`git push -u`・Claude Code の「常に許可」の保存も失敗する）。
- **理由:** dev の中のコードが、ホストで承認なしに動くファイル（`initializeCommand`、dev の定義、git のフックと設定、Claude Code のフックと許可）を書き換えられないようにするため。
- **中から見えないもの:** ルートの `.env` と `backups/`。空のファイルと空のフォルダーを重ねてある（2026-12-29 に、作り直したコンテナで確かめた。`.env` は 0 バイト、`backups/` は空で書けない。`.devcontainer/` と `.claude/` にも書けない）。`.env` の値のうち dev に届くのは、`.devcontainer/docker-compose.yml` の `environment` に名前を書いたものだけ（DB のパスワードを含む `DATABASE_URL` と、アプリの設定）。
- **残る経路:** `scripts/`（`.claude/settings.json` が `scripts/verify.sh` を承認なしで許可している）と `.vscode/` は書き込める。コンテナの中で触れた範囲は、コミットの前に差分で確かめる。`.git/sensitive-terms` も、コンテナから見える。

## イメージの版

Compose・Dockerfile・CI のイメージは、`タグ@sha256:…` で固定する（ダイジェストは、amd64・arm64 をまとめた索引のもの）。自動では上がらない。上げるときは、`docker buildx imagetools inspect <イメージ:タグ>` の `Digest` に書き換え、`scripts/check-versions.sh` とテストを流す。Postgres は 3 ファイルで同じ値にする（`check-versions.sh` が確かめる）。

## メニューの写真

メニューの写真は、Git に置く生成済みの画像（`frontend/public/images/menu/<code>.jpg`）。写真がある品の code を `frontend/src/lib/shop/menu-images.ts` に足すと、メニューのカードに出る（無い品は写真なし）。生成は課金されるので承認制。手順・認証（Vertex AI の ADC）・確認の項目は [scripts/generate-images/README.md](../scripts/generate-images/README.md)。

## テスト

| 対象 | コマンド | 前提 |
|---|---|---|
| バックエンド | `cd backend && ../scripts/with-test-services.sh go test -race -count=1 ./...` | 開発コンテナ（使い捨ての Postgres 17 を、テストの間だけ動かす）。Go（`backend/go.mod` の版以上）。旧 Python の API の応答（`testdata/golden_api.json`）の再生・チャットの評価（`eval_test.go`）を含む |
| 評価（チャット） | 上のバックエンドのテストに含まれる（`backend/eval_test.go`。golden set 32 件と安全の評価。実 API は呼ばない）。単独なら `../scripts/with-test-services.sh go test -run TestEval ./...` | 同上（[evals/README.md](../evals/README.md)） |
| フロントエンド | `cd frontend && npm ci && npm test && npm run build && npm run typecheck` | Node 24。`typecheck` は `build` の後 |
| E2E（実ブラウザー） | `cd frontend && ../scripts/with-test-services.sh npm run test:e2e` | Playwright（Chromium）。**開発コンテナで流す。** 使い捨ての Postgres に `shop_order_e2e` を作り直し、API（`go run . e2e-server`。ダミーの履歴 90 日〔宅配つき〕。ポート 8401）と画面（`next build` → `next start`。ポート 3401）を立てる。Go が要る。Chromium は、コンテナの作成時に `.devcontainer/install-playwright.sh` が取得する（`~/.cache/ms-playwright`。ボリューム `shoporder-playwright-browsers` なので、作り直しても残る）。決済・配達・通知・チャットは模擬で、実 API は呼ばない |
| まとめて | `scripts/verify.sh [backend\|frontend\|e2e\|lint\|all]` | 依存は先に入れておく（インストールはしない）。バックエンドと E2E の段は、開発コンテナでは、使い捨ての Postgres を自分で動かす。ほかの場所では、`TEST_DATABASE_URL` を環境変数で渡さないか、そのホストが localhost・127.0.0.1・[::1] 以外だと「未実行」（使い捨てのサーバーなら、`VERIFY_ALLOW_REMOTE_DB` にそのホスト名を入れて解除。完全一致）。終了コード: 0 = すべて合格 / 1 = 失敗あり / 2 = 未実行がある / 64 = 引数の誤り |

- `TEST_DATABASE_URL` が指すサーバーでは、テスト用の DB を `DROP DATABASE IF EXISTS` → `CREATE` で作り直す。**使い捨てのサーバーに向ける。** 消す前に、`backend/guards.go` が、ホスト（`test-db`・`localhost`・`127.0.0.1`・`::1` だけ）と DB 名（`shop_order_*` だけ）を完全一致で検査し、外れれば止まる（`e2e-server` も同じ）。無いと、DB を使うテストは飛ばされる（CI は、スキップが 1 件でもあれば落とす）。
- 開発コンテナの外で流すときの、使い捨ての Postgres の例: `docker run -d --rm --name shoporder-test-pg -p 127.0.0.1:55432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17`（URL は `postgresql://postgres@127.0.0.1:55432/postgres`）。
- E2E（`frontend/e2e/`、2026-11-22 に導入）の範囲: 店頭受け取りの通し（他店のスタッフに出ない確認つき）、宅配の通し（住所・翌日の時間枠 → 調理 → 配車 → 配達員 → 暗証コード。集荷前は暗証コードが出ない確認つき）、チャットでの注文（店頭と宅配。「はい」では確定しない・押し直しても注文は 1 つ・他人の会話は開けない・幅 390px）、注文ごとの連絡とお知らせ（店頭と宅配。届く・未読が増える・開くと既読・配達員も返せる・幅 390px）、店長の分析（確認の内容は [analytics.md](analytics.md)）、個別の顧客（理由を選んで一覧と 1 人を開くと操作履歴に 2 行・読み直しでは増えない・幅 390px）。テストごとに顧客の開発用ログイン名（Cookie）を分ける（`e2e/support/accounts.ts`）。`npm run build` と E2E は、どちらも `frontend/.next` を使うので、同時には流せない（`frontend/scripts/next-lock.mjs` が、後から始めた方を断る）。`scripts/verify.sh`（引数なしか `e2e`）にも入っている。直している間は、触れた spec だけを `../scripts/with-test-services.sh npm run test:e2e -- e2e/<名前>.e2e.ts` で流す。
- E2E のためにイメージへ足したもの: Chromium に要るライブラリーとフォント（`.devcontainer/Dockerfile`。ヘッドレスなので xvfb は入れない）。足した後は、開発コンテナの再ビルドが要る（ホストで行う）。
- ホストの `node_modules` は、Linux 用のことがある。動かなければ、スクラッチのコピーで `npm ci` して流す（`scripts/verify.sh` の冒頭）。

## マイグレーション

番号付き SQL（`backend/migrations/NNNN_名前.sql`。バイナリに埋め込む）を足すだけ。適用済みのファイルは書き換えない（sha256 を記録していて、変わると止まる）。`DROP` / `TRUNCATE` は足さない。実行は advisory lock で 1 つずつ。

開発コンテナの `scripts/dev.sh` は、起動のたびに、未適用のものを流す（無ければ何もしない）。状態だけを見るとき・手で流すときは、開発コンテナの中で次を流す（`DATABASE_URL` は設定済み）。

```bash
cd backend
go run . migrate --status     # DB を変えずに、適用済みと未適用を見る（--dry-run も、DB を変えない）
go run . migrate              # 未適用を流す
```

新しいマイグレーションを足したあとは、流す前（`scripts/dev.sh` を起動する前）に、ホストでバックアップを取る（開発コンテナからは、`backups/` に書けない）。

```bash
mkdir -p backups
docker compose exec -T db pg_dump -U shoporder -Fc shoporder > backups/shoporder.dump.new
ls -l backups/shoporder.dump.new            # サイズが 0 でないことを確かめてから
mv backups/shoporder.dump.new backups/shoporder.dump
```

サービスごとのコンテナの形（README のクイックスタート）では、ホストで `docker compose run --rm --build migrate` を流す（`--build`: マイグレーションを足したあとは、イメージを作り直す）。状態は `docker compose run --rm migrate migrate --status`。

API と worker は、台帳を書き換えられない DB ロール `shop_order_app` で動く（[data-model.md](data-model.md)「DB のロール」）。**0012 を適用していない DB には接続できず、起動しない。** `scripts/dev.sh` は、API と worker の前に `migrate` を流す。サービスごとのコンテナでは、コードを新しくしたら、`up --build` の前に、上の `migrate` を流す。0016 を適用していない DB では、起動はするが、お知らせの表（`notifications`）が無いので、注文の状態を変える操作（受付・取消しなど）が失敗する。

**0017 を適用したあとは、`api analytics-build` を 1 回流す。** 流すまで、個別の顧客の画面に、注文の履歴が出ない。仮名 ID の鍵（`ANALYTICS_PSEUDONYM_KEY`）は、前の集計と同じものを渡す（違うと、何も変えずに止まる）。`seed --reset --history` で入れたダミーの鍵は、`backend/settings.go` の `devPseudonymKey`（秘密ではない）。新しく `seed --reset --history` を流すときは、集計も作るので要らない。

```bash
# 開発コンテナの中
cd backend && ANALYTICS_PSEUDONYM_KEY="$ANALYTICS_PSEUDONYM_KEY" go run . analytics-build
# ホスト（サービスごとのコンテナ）
docker compose run --rm -e ANALYTICS_PSEUDONYM_KEY="$ANALYTICS_PSEUDONYM_KEY" migrate analytics-build
```

`backups/` は Git の管理外。

確認の範囲: 開発コンテナの中の `go run . migrate --status` は、2026-12-29 に実行して確かめた（0001〜0017 が適用済み・未適用なし）。開発コンテナの中の `go run . migrate`（未適用がある DB への適用）と `go run . analytics-build` は、未確認（サブコマンドがあることは `backend/main.go` で確認）。

## ダミーデータ

`seed` は、`DEMO_DATA=allow` が無いと実行を拒否する。**本番の DB に向けない。** `scripts/dev.sh` は、DB が空（店が 1 件も無い）のときだけ、オプションなしの `seed` を流す。手で流すときは、次のどちらか。

- 開発コンテナの中: `cd backend && DEMO_DATA=allow go run . seed [オプション]`（`DATABASE_URL` は設定済み）。
- ホスト（サービスごとのコンテナ。`profile: tools`）: `docker compose run --rm --build seed`（Compose の定義が `DEMO_DATA=allow` を渡す）。オプションを付けるときは、`docker compose run --rm seed seed --reset --history` の形になる（`seed` サービスの `command` を上書きする）。

| 実行 | 何をするか |
|---|---|
| `api seed`（オプションなし） | 足りない店・メニュー・在庫・デモのスタッフ・宅配の区画と配達員を入れる（何度流しても、増えない。価格・レシピ・スタッフは書き直す。**スタッフのパスワードも、既定の値へ戻る**。在庫の数は上書きしない） |
| `api seed --reset` | 店・メニュー・在庫・注文・スタッフ・チャットを消して入れ直す |
| `api seed --reset --history` | 上に加えて、過去 90 日のダミーの注文・在庫の台帳と、分析の日次集計を入れる。**店長の画面に過去の推移を出すには、これが要る**（`--reset` と一緒のときだけ） |
| `api seed --reset --history --delivery` | 上の注文の一部を、宅配に変える（配達・時間枠・不在・再配達つき。`--history` と一緒のときだけ）。**宅配の分析に数字を出すには、これが要る** |

**`--reset` を付けて流すと、開発 DB の注文が消える。先に上のバックアップを取る。** ホストの `docker compose run --rm seed seed --reset --history` は、2026-11-21 に実行して確かめた（店 12・メニュー 15・宅配の区画 4・配達員 8 に加え、注文 1,863 件・order_events 10,904 件・顧客 120 人が入った。所要は約 3 秒）。開発コンテナの中の `go run . seed` と、`scripts/dev.sh` が空の DB に `seed` を流す分岐は、未確認（2026-12-29 に確かめたのは、データのある DB で `scripts/dev.sh` が `seed` を流さないことだけ）。

デモのスタッフ（各店 `staff-<店の code>@oasis-cafe.example`、店長 `manager@oasis-cafe.example`、配達員 `courier-<店の code>-<連番>@oasis-cafe.example`）のパスワードは、環境変数 `DEMO_STAFF_PASSWORD`（既定 `oasis-demo-pass`。ダミーで、秘密ではない）。Compose の `seed` はこの変数を渡さないので、変えるときは `docker compose run --rm -e DEMO_STAFF_PASSWORD=… seed` のように渡す（開発コンテナの中では、`go run . seed` の前に `DEMO_STAFF_PASSWORD=…` を付ける）。

## 注文・在庫の設定値

- 支払い期限（在庫の確保の期間）は 15 分で、`backend/limits.go` の `reservationTTL`。設定（環境変数）にはなっていない。
- worker は、既定で 30 秒ごとに、期限を過ぎた注文を取り消して確保を戻す（`WORKER_INTERVAL_SECONDS`）。API も、読み取りと確定の前に同じ処理を呼ぶ。
- worker は、1 日 1 回、在庫の台帳と残高を照合する（`RECONCILE_HOUR`。店のローカル時刻の 0〜23。既定 3。`off` で流さない）。すぐ確かめるときは、開発コンテナの中で `cd backend && go run . reconcile`（サービスごとのコンテナでは、ホストで `docker compose run --rm worker reconcile`）。どちらも読むだけ（[order-flow.md](order-flow.md)「夜間の照合」）。開発コンテナの中での実行は未確認（サブコマンドがあることは `backend/main.go` で確認）。
- 開発の設定（`scripts/dev.sh` と、ルートの `docker-compose.yml` の `api`）は `ORDER_HOURS_CHECK=off`（営業時間・定休日・ラストオーダー・販売時間帯を見ない。季節の期間と臨時休業は見る）と `AUTH_MODE=dev`（顧客は `X-Dev-User` ヘッダーの名前、無ければ `demo-customer`）。`APP_ENV` が `development` か `test` 以外（未設定を含む）のときは、`AUTH_MODE=dev`・`ORDER_HOURS_CHECK=off`・模擬決済のどれも、単独で起動を拒否する（`backend/auth.go`）。今は本物のログインが無い（P6）ので、`development` か `test` 以外では API は起動しない。

## 名前の決まり（Compose・コンテナ・ラベルは、JobNavi・DocuNavi にそろえた）

| もの | 名前 |
|---|---|
| Compose のプロジェクト名 | `shoporder`（`jobnavi`・`docunavi` と同じく、小文字で区切りなし） |
| コンテナ | `shoporder-db` / `-api` / `-worker` / `-frontend`（道具は `-migrate` / `-seed`） |
| ボリューム・ネットワーク | `shoporder_pg-data` など（Compose が `<プロジェクト名>_<名前>` で作る） |
| VS Code のコンテナ一覧のグループ | ラベル `local.ui.group: "App-ShopOrder"`（`containers.containers.groupByLabel`（`.vscode/settings.json` とユーザー設定）がこのラベルを読む。動作には影響しない） |
| DB・ユーザー | `shoporder`（`jobnavi`・`docunavi` と同じく、プロジェクト名と同じ） |
| ローカルのフォルダー | `ShopOrder`（`jobnavi`・`docunavi` は小文字。2026-11-21 にユーザーが、フォルダー名は変えないと決めた） |

Compose の `name:` を変えると、ボリューム名が変わり、旧名の DB のデータは孤立する。変えたときは、旧ボリュームの中身を新ボリュームへ写してから起動する。同様に、`POSTGRES_DB` と `POSTGRES_USER` は、空のデータ領域の初期化にしか効かない。既存のボリュームの DB とロールの名前を変えるには、バックアップを取り、API・worker・画面を止めてから、別の一時的なスーパーユーザーで `ALTER DATABASE … RENAME TO …` と `ALTER ROLE … RENAME TO …` を流す（接続中の DB と、接続している自分自身のロールは改名できない）。
