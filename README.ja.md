# ShopOrder

[![CI](https://github.com/Starlight-Tree/ShopOrder/actions/workflows/ci.yml/badge.svg)](https://github.com/Starlight-Tree/ShopOrder/actions/workflows/ci.yml)

[English](README.md) | 日本語

架空の惑星ザーハードのアルカ市に 12 店舗を持つカフェチェーン「オアシス珈琲」の、注文と宅配のアプリです（Go、Next.js、Postgres 17、Docker Compose）。お客様は画面かチャットで注文し、店は調理ボードと在庫を使い、店長は分析を見ます。店・人・通貨「ルミ」・データはすべて架空で、支払いとチャットのモデルは模擬です。

| メニュー。選んだ店の、ドリンク・フード・豆 |
|---|
| <a href="docs/screenshots/01-menu.jpg"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/01-menu-dark.jpg"><img alt="メニュー。選んだ店の、ドリンク・フード・豆" src="docs/screenshots/01-menu.jpg"></picture></a> |

| 調理ボード（店のスタッフ） | 店長の分析 |
|---|---|
| <a href="docs/screenshots/04-staff-board.jpg"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/04-staff-board-dark.jpg"><img alt="調理ボード。段階ごとの注文。10 分を超えて待つ支払い済みの注文は目立つ表示" src="docs/screenshots/04-staff-board.jpg"></picture></a> | <a href="docs/screenshots/06-manager-overview.jpg"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/06-manager-overview-dark.jpg"><img alt="概況。今日の売上・注文数・客単価と、直近 28 日の売上の折れ線" src="docs/screenshots/06-manager-overview.jpg"></picture></a> |

## 特徴

- **注文:** 店を選び、カートに入れ、確認して、模擬決済で支払い、進み具合を見ます。店頭受け取りと宅配があります。
- **店の画面:** ログインした店の、調理ボードと在庫。宅配には、配車と配達員の画面があります（区画・時間枠・受け取りの暗証コード）。
- **二重に売らない在庫:** 在庫は追記だけの台帳です。確定で確保し、15 分で支払われなければ戻します（[ADR 0004](docs/decisions/0004-inventory-ledger-and-reservation.md)）。
- **チャットでの注文:** AI は、店頭受け取りでも宅配でも、カートの下書きまで。確定も決済もしません（[ADR 0003](docs/decisions/0003-chat-never-confirms-orders.md)）。
- **お知らせと連絡:** 注文が進むと、アプリ内のお知らせが届きます。注文ごとに、お客様・店・配達員が連絡できます。
- **店長の分析:** 売上・商品・時間帯・在庫・宅配・顧客（RFM・コホート）。数字は、生成した 90 日分の履歴から出します（[docs/metrics.md](docs/metrics.md)）。全店の店長だけが、理由を選んで、1 人の注文を仮名 ID で見られます。見た記録は残ります。
- **権限:** API が毎回、店とロールを確かめます。他店のデータは 404 です。
- **既定は模擬:** 決済・配達・チャットのモデルは差し替えられます。本物は、明示的な承認を得てからです（[ADR 0005](docs/decisions/0005-mock-first-providers.md)）。

## 開発方針

**AI 駆動開発です。AI への規則、ADR、テストで進め方を縛っています。**

- **AI への規則:** [CLAUDE.md](CLAUDE.md) に、承認が要る操作（コミット・プッシュ・実 API など）を書き、`.claude/hooks/` のフックが危ないコマンドを止めます。
- **設計の判断:** 選択肢のある決定は、ADR に残します（[docs/decisions/](docs/decisions/README.md)）。
- **検証:** 使い捨ての Postgres での Go のテスト、実ブラウザーの E2E（Playwright）、実 API なしで流すチャットの評価（[evals/README.md](evals/README.md)）。

## クイックスタート

Docker が要ります。初めての環境（空の DB）では、`migrate` と `seed` を 1 回ずつ実行します（`up` では起動しません）。

```bash
docker compose up -d db
docker compose run --rm migrate         # 番号付き SQL のマイグレーション
docker compose run --rm --build seed    # ダミーの店・メニュー・在庫・デモのスタッフ
docker compose up -d --build
```

<http://localhost:3410> を開きます（API の死活確認: <http://localhost:8410/health>）。お客様は、開発ではログイン不要です。デモのアカウントはローカル専用で、すべてダミーです。パスワードは、どちらも `oasis-demo-pass` です。

| 誰 | ログインの画面 | メール |
|---|---|---|
| 店のスタッフ | <http://localhost:3410/staff/login> | `staff-residential-main@oasis-cafe.example` |
| 店長 | <http://localhost:3410/manager/login> | `manager@oasis-cafe.example` |

店長の画面に過去の売上を出すには、ダミーの履歴を入れます（デモのデータは入れ直しになります）: `docker compose run --rm seed seed --reset --history`（宅配の分析も出すなら `--delivery` を足します。[docs/development.md](docs/development.md)）。

開発は、開発コンテナ（`.devcontainer/`。VS Code の「Reopen in Container」）で行います。中で `scripts/dev.sh` を実行すると、同じ画面が <http://localhost:3400> で動きます。既にある DB の扱いとテストは [docs/development.md](docs/development.md) にあります。

## 仕組み

```mermaid
flowchart LR
    AI["AI の店員<br/>（模擬）"] -->|"カートの下書きだけ"| C["カート"]
    C -->|"画面の<br/>確定ボタン"| P["注文の確定<br/>在庫を確保"]
    P -->|"支払い（模擬）"| S["店が受けて<br/>調理"]
    P -.->|"15 分<br/>支払いなし"| X["取消し<br/>在庫を戻す"]
    S --> H["店頭で<br/>受け渡し"]
    S --> D["宅配<br/>（配達員・<br/>暗証コード）"]
```

注文の確定は、同じ DB のトランザクションの中で在庫を確保するので、2 つの注文が同じ在庫を取ることはありません。15 分支払われなかった注文は、worker が取り消して在庫を戻します。AI はカートに入れて確認カードを出すまでで、注文を確定するのは画面のボタンだけです。詳しくは [docs/order-flow.md](docs/order-flow.md) と [docs/chat.md](docs/chat.md)。

## アーキテクチャ

```mermaid
flowchart LR
    B[ブラウザー] --> F["Next.js<br/>frontend（:3410）"]
    F -->|"サーバー側から呼ぶ"| A["Go の API<br/>backend（:8410）"]
    A --> DB[("Postgres 17")]
    W["worker<br/>（API と同じ<br/>イメージ）"] --> DB
```

Docker Compose で、DB・API・worker・画面を動かします。本番環境はありません。ブラウザーは API を直接呼ばず、画面のサーバー側が呼びます（[docs/api.md](docs/api.md)）。店のスタッフと店長は、別々にログインします。詳しくは [docs/architecture.md](docs/architecture.md)。

## ドキュメント

文書は日本語です。

### まず読む

| 文書 | 内容 |
|---|---|
| [docs/roadmap.md](docs/roadmap.md) | 段階（P0〜P6）と状態 |
| [docs/development.md](docs/development.md) | 開発コンテナ、テスト、マイグレーション、ダミーデータ |

### 企画・要件

| 文書 | 内容 |
|---|---|
| [docs/world.md](docs/world.md) | 架空の世界。店・メニュー・価格（正本） |
| [docs/requirements.md](docs/requirements.md) | 誰が何をするか、範囲、未決 |

### 設計

| 文書 | 内容 |
|---|---|
| [docs/architecture.md](docs/architecture.md) | 構成、認証、スタック、個人情報 |
| [docs/data-model.md](docs/data-model.md) | テーブルと制約 |
| [docs/order-flow.md](docs/order-flow.md) | 注文の状態、在庫の確保、宅配の決まり、お知らせ |
| [docs/chat.md](docs/chat.md) | チャットでの注文。ツール、安全、評価 |
| [docs/analytics.md](docs/analytics.md) | 分析の画面、顧客データの作法 |
| [docs/metrics.md](docs/metrics.md) | 指標の定義 |
| [docs/api.md](docs/api.md) | 画面とバックエンドの間の API の約束 |
| [docs/decisions/](docs/decisions/README.md) | 重要な決定（ADR） |
| [CLAUDE.md](CLAUDE.md) | AI コーディングエージェント向けの規則 |

### 検証・記録

| 文書 | 内容 |
|---|---|
| [evals/README.md](evals/README.md) | チャットの評価。実 API なしで流します |
| [docs/go-migration.md](docs/go-migration.md) | API を Python から Go に置き換えた記録。範囲と確かめ方 |

## このリポジトリについて

ポートフォリオとして公開している個人開発です。API キーなどの秘密情報は含みません（`.env` は Git の管理外です）。

## ライセンス

[MIT](LICENSE)
