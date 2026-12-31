# 全体設計

要件は [requirements.md](requirements.md)。データは [data-model.md](data-model.md)、注文・在庫・配達は [order-flow.md](order-flow.md)、チャットは [chat.md](chat.md)、分析は [analytics.md](analytics.md)、段階は [roadmap.md](roadmap.md)。

出どころの注記: 以下のスタックは、JobNavi・DocuNavi の依存ファイルとコードの読み取り（2026-11-21、調査 Workflow `wf_40ca9603-6e8`）に基づく。「最新トレンド」の言い方は、既存 2 プロジェクトが採っている構成（Next.js の App Router、AI SDK のストリーミング、Postgres 中心）に合わせるという意味で、今回あらためて市場の動向を調べたものではない（一般知識）。

## 構成

```
ブラウザ ─ Next.js 16（画面 3400。Server Component から API を呼ぶ）
              │  └ /api/chat・/api/notifications（Route Handler。チャットの SSE の中継と、顧客のお知らせの取り直し）
              │  └ まだ無い: Better Auth（P6。顧客の Google ログイン。Next.js の中で動く）
              ▼
           Go の API（8400）──┬─ Postgres 17（db。ホストへは出さない）
           worker ────────────┘
             （API と同じイメージ。予約の期限切れ・掃除・夜間の在庫の照合・模擬の配達進行〔既定は off〕）
```

- **API はサーバー側から呼ぶ**（JobNavi と同じ）。ブラウザは API を直接呼ばず、CORS に頼らない。チャットのストリーム（`POST /api/chat`）と、顧客のお知らせの取り直し（`GET /api/notifications`）は、Route Handler が中継する。
- **ロールは 2 系統。** 顧客は Better Auth（Google）→ 15 分の JWT → API が JWKS で検証（P6。まだ無い）。店のスタッフ（staff・courier・manager）は、API が発行する不透明トークン（`token_hash` だけ保存）を HttpOnly Cookie で持つ。アカウント・セッション・Cookie が別（JobNavi の求職者 / 園と同じ）。開発の既定は `AUTH_MODE=dev`（固定のダミー利用者で入る。本番相当の設定では起動を拒否）。
- **権限は API の 1 か所の関門で決める。** 利用者・店・ロールはセッションから取り、リクエストの値を信用しない。他人の注文・他店のデータは SQL の `WHERE` に所有者・店の条件を入れ、取得前に絞る（他は 404）。
- **差し替え口（設定で選ぶ。既定は模擬）:** JobNavi の `Storage` と同じ型。許さない値は設定の誤りとして失敗させ、別の実装へ黙って落とさない（配達・LLM・通知は起動時に検査する）。
  - **決済（`PaymentProvider`）:** 模擬だけ。Go の interface（`backend/payment.go`）。実決済はまだ無い（P6）。
  - **配達（`DeliveryProvider`）:** 模擬（`mock`）と自前（`inhouse`）。interface は無く、設定の値で分ける。外部の事業者はまだ無い。
  - **LLM（`ChatModel`）:** 模擬だけ。Go の interface（`backend/chat_model.go`）。Gemini はまだ無く、選ぶと起動時にエラーになる（P6）。
  - **通知（`Notifier`）:** アプリ内のお知らせだけ（`backend/notifications.go`）。Web Push・メールは P6。
- **画面の更新:** MVP は短い間隔の再取得（ポーリング）。調理ボード・追跡画面で足りなくなったら、Postgres の `LISTEN/NOTIFY` と SSE にする（ADR で決める）。
- **画像:** メニュー写真は、Git に置く生成済みの画像。`frontend/src/lib/shop/menu-images.ts` に code を足した品だけ出る（無い品は写真なし）。生成は課金されるので承認制。手順は [development.md](development.md)「メニューの写真」。

## スタック

| 層 | 選ぶもの | 理由 |
|---|---|---|
| バックエンド | Go 1.26（標準ライブラリ + pgx。生 SQL。ORM なし）、argon2 | JobNavi と同じ（2026-11 に Python から置き換えた。[go-migration.md](go-migration.md)）。SQL を読んで権限・ロックを確かめやすい |
| DB | Postgres 17。拡張なし（pgvector・PostGIS は使わない） | JobNavi と同じ。地図は区画の表で足りる |
| マイグレーション | JobNavi の実行器を写す（番号付き SQL・sha256・DROP 禁止・advisory lock）。**0001 から連番**（JobNavi の「既存の初期スキーマとの照合」は、既存の DB が無いので持ち込まない） | 流儀を揃える |
| 画面 | Next.js 16（App Router）、React 19、TypeScript、Vitest | JobNavi・DocuNavi と同じ |
| グラフ | Recharts v3 を直接使う（shadcn/ui の Chart は使わない。[analytics.md](analytics.md)「状態」）。ヒートマップとコホート表は HTML の `<table>` + CSS 変数の色 | SVG・CSS 変数でダークに対応。表は読み上げられる（調査: 公式の文書で確認、2026-11-21） |
| チャットの画面 | `ai` + `@ai-sdk/react` の `useChat`（UI message stream） | DocuNavi と同じ |
| チャットのバックエンド | 素の Go のループ（`backend/chat_agent.go`。LangGraph・langchain は使わない）。ガードは DocuNavi の `guardrails.py` を写した（`backend/chat_guardrails.go`） | 短い 1 ターンで終わるので、状態の保存・再開が要らない（[chat.md](chat.md)「構成」）。LLM は `ChatModel` の裏 |
| テスト | go test（使い捨て Postgres。旧 Python の応答の再生を含む）、Vitest、Playwright（E2E。開発コンテナと CI で流す。[development.md](development.md)） | JobNavi と同じ |
| 開発環境 | devcontainer の中で、API・worker・画面をプロセスとして動かす（`scripts/dev.sh`。ポートは 3400 / 8400）。DB だけ別のコンテナ。サービスごとのコンテナの Docker Compose（db・api・frontend・worker。道具は `profile: tools`。ポートは 3410 / 8410）は、README のクイックスタート用。Node 24・Go 1.26 | 2026-12-29 に、StoreChat と同じ形に替えた（ユーザーの決定。手順は [development.md](development.md)「開発コンテナ」）。それまでは JobNavi と同じ、サービスごとのコンテナ（開発コンテナからは Docker のプロキシ越しに再起動し、テスト用の DB はコンテナ `shoporder-test-db` が動き続けていた） |
| CI | GitHub Actions（外部 API を呼ばない。デプロイを含まない） | JobNavi と同じ |
| 秘密 | 環境変数。Git 管理外の `.env`。Infisical は本番を決めるときに決める | 開発は秘密が要らない（模擬） |

**持ち込まないもの:** DocuNavi の SQLite → Postgres 変換層と自作のチェックポイント（最初から Postgres の SQL を書く）、Go の SSE 中継（Cloud Run の都合。ローカルでは不要）、Cloudflare Workers の配備（公開先は未決）。

## 流用の地図

| 元 | 写す先 | 変える点 |
|---|---|---|
| JobNavi `backend/app/migrate.py`・`migrations/` | `backend/migrate.go`（済み） | 初期スキーマの照合を除き、0001 から連番・ロックの鍵 |
| JobNavi `settings.py`・`storage.py` の型・`test_demo_guard.py` | `backend/settings.go`（差し替え口の選択と `DEMO_DATA` の門番）・`payment.go`・`chat_model.go` | Provider の種類 |
| JobNavi `auth.py`・`jwt_auth.py`・`garden.py` | `backend/auth.go`・`security.go`（顧客の JWT はまだ無い。P6） | ロール（staff / courier / manager）と店の条件 |
| JobNavi `seed_demo.py` の作法（`demo_key`・`--reset`・`--extend`） | `backend/seed.go`・`seed_data.go`・`seedhistory.go` | 12 店・メニュー・注文の履歴 |
| JobNavi `recruits.py` の検索・facets | メニューの絞り込み（今は、画面のカテゴリのタブと、チャットの `search_menu`） | 種類（今はカテゴリだけ。温度・アレルゲンはまだ無い） |
| DocuNavi `guardrails.py`・`graph.py`・`tools.py`・`resilience.py`・`ui_stream.py`・`routes.py` | `backend/chat_*.go`・`routes_chat.go` | プロンプト・ツールを注文用に。確定系のツールは置かない。`graph.py`（LangGraph）は写さず、素の Go のループにした |
| DocuNavi `useChat.ts`・`MessageList`・`Composer` | `frontend/src/chat/`（済み。2026-12-26） | 出典カードを商品・カート・確認カードに |
| DocuNavi の評価（golden・規則ベースの評価器） | `backend/eval_test.go`（説明は [evals/README.md](../evals/README.md)） | 確定が 0 回・他人の注文が出ない・価格が結果にある |
| 両方の `.claude/`・`CLAUDE.md` の構成・ADR | 済み（`.claude/`・`docs/decisions/`） | ShopOrder 向けに書き直し済み |

## ディレクトリ

```
backend/   Go の API（1 つの package main。ファイルごとの役割は go-migration.md「構成」）, migrations/, testdata/
frontend/  app/（(shop)・staff・manager・shop-actions・api）, src/（chat・contact・components・lib・styles・test）, e2e/, public/images/menu/, scripts/
evals/     README だけ（チャットの評価の説明。評価のコードは backend/eval_test.go）
scripts/   dev.sh・with-test-services.sh・air.toml・verify.sh・check-versions.sh・check-sensitive-terms.sh・generate-images/
docs/      world.md ほか。決定は docs/decisions/
```

## セキュリティと個人情報

- 住所・電話・注文の中身・チャットの本文は個人情報。ログに出さない（ユーザー ID は SHA-256 の先頭 16 桁）。チャットの会話ログにも保存期間と削除を持たせる。
- 注文の金額・状態の記録と、顧客の個人項目（氏名・住所・電話・配達メモ・写真）は別に持つ。退会・期限切れでは、個人項目だけ消して注文の数値は残す（匿名化。設計。退会の処理も、住所の期限の掃除も、未実装）。
- 分析用には仮名 ID（HMAC。鍵は別管理）だけを渡す。5 人未満のセルは出さない。
- 入力は固定文のエラー。例外の文字列・パスを応答に含めない。レート制限と 1 注文の品数・金額の上限を API に置く。
- ダミーデータの投入は `DEMO_DATA=allow` を渡した環境だけ（JobNavi と同じ門番）。

## 費用

ローカルの Docker Compose だけなので、**追加の費用は 0**（実測ではなく設計上の見積もり）。実 API（Gemini）を使うのは、承認を得た検証のときだけで、無料キーに限る。公開先に置く場合の月額は未計算（未決）。
