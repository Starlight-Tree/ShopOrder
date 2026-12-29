#!/usr/bin/env bash
# 検査の入口。CI（.github/workflows/ci.yml）に近い検査を、ローカルで 1 コマンドで流す（JobNavi の scripts/verify.sh を小さくしたもの）。
#
#   scripts/verify.sh [backend|frontend|e2e|lint|all]...     （引数なし = all。複数指定できる）
#
# 段（CI のジョブとの対応）:
#   backend   CI の backend ジョブ。gofmt・go vet・`go test -race -count=1 -v ./...` と、スキップが 1 件でもあれば落とす検査
#   frontend  CI の frontend ジョブ。npm test → build → typecheck（この順。typecheck は build の後）
#   e2e       CI の e2e ジョブ。実ブラウザー（Chromium）での通し（npm run test:e2e）。API（8401）と画面（3401）を自分で立てて、終わると止める
#   lint      版の整合（scripts/check-versions.sh）と、docker-compose.yml の構文検査（.env は読まない）
#
# CI と違う点（合格しても「CI と同じ」とは言えない）:
#   - 依存の導入（npm ci）と、backend イメージのビルドはしない。Go（go.mod の版以上）と frontend/node_modules は先に用意する
#     （ホストの node_modules は Linux 用のことがある。動かなければ、スクラッチのコピーで npm ci して流す）。
#   - Postgres サーバーの版（CI は 17）は見ない。
#   - actionlint・zizmor（ワークフローの検査）は、まだ入れていない。
#
# 環境変数:
#   TEST_DATABASE_URL  backend・e2e が使う、使い捨ての Postgres 17（DROP DATABASE IF EXISTS → CREATE をするので、テスト用のサーバーに向ける）。
#                      開発コンテナでは、渡さなくてよい（scripts/with-test-services.sh を通して流し直し、この検査の間だけ DB を動かす）。
#                      渡すときは、ホストが localhost / 127.0.0.1 / ::1 でなければ流さない。使い捨てのサーバーなら、
#                      VERIFY_ALLOW_REMOTE_DB にそのホスト名を入れる（完全一致。1 などの「全部許す」値は効かない）
#   GO                 go の実行ファイル（既定は PATH の go）
#
# 段は、いつも順に流す。frontend と e2e は同じ frontend/.next にビルドするので、同時には流せない（別の端末で流していたら、frontend/scripts/next-lock.mjs が断る）。
# 流せない段は「未実行」と出す。合格とは数えない。失敗しても残りの段は流し、最後にまとめて出す。
# 終了コード: 0 = すべて実行して合格 / 1 = 失敗あり / 2 = 失敗は無いが未実行がある / 64 = 引数の誤り
set -uo pipefail

root="$(git rev-parse --show-toplevel)"
cd "$root"

groups=()
for a in "$@"; do
  case "$a" in
    backend | frontend | e2e | lint | all) groups+=("$a") ;;
    -h | --help) sed -n '2,/^set -uo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) printf '不明な引数: %s（backend|frontend|e2e|lint|all）\n' "$a" >&2; exit 64 ;;
  esac
done
[[ ${#groups[@]} -gt 0 ]] || groups=(all)
wants() { local g; for g in "${groups[@]}"; do [[ "$g" == all || "$g" == "$1" ]] && return 0; done; return 1; }

# DB を使う段は、テスト用の DB をこの検査の間だけ動かす入口（scripts/with-test-services.sh）を通して、流し直す。
# 接続先が渡されているときと、Postgres のサーバーが無いところ（ホスト）では、流し直さない。
if { wants backend || wants e2e; } && [[ -z "${TEST_DATABASE_URL:-}" && -x /usr/lib/postgresql/17/bin/initdb ]]; then
  exec scripts/with-test-services.sh scripts/verify.sh "$@"
fi

# 空の配列で初期化する（`declare -a` だけだと、bash 5.2 で `${#failed[@]}` が set -u に引っかかる）
passed=() failed=() skipped=()
log="$(mktemp -t shoporder-verify.XXXXXX)"
trap 'rm -f "$log"' EXIT

record() { # 段の名前, 終了コード
  if [[ "$2" -eq 0 ]]; then passed+=("$1"); else failed+=("$1"); printf -- '--- %s の出力の末尾 ---\n' "$1"; tail -n 25 "$log"; fi
}

go_bin="${GO:-go}"
# DB と Go を使う段（backend・e2e）を流せない理由。流せるなら空
db_blocker() {
  local url="${TEST_DATABASE_URL:-}" host
  host="$(printf '%s' "$url" | sed -E 's#^[a-z+]+://([^@/]*@)?(\[[^]]*\]|[^:/?]*).*#\2#')"
  if [[ -z "$url" ]]; then
    printf 'TEST_DATABASE_URL が未設定'
  elif ! command -v "$go_bin" >/dev/null 2>&1; then
    printf '%s が無い（Go を入れる。版は backend/go.mod）' "$go_bin"
  elif [[ "$host" != localhost && "$host" != 127.0.0.1 && "$host" != "[::1]" && ( -z "$host" || "${VERIFY_ALLOW_REMOTE_DB:-}" != "$host" ) ]]; then
    printf 'TEST_DATABASE_URL のホストが localhost ではない（テスト用のサーバー以外へは流さない。使い捨てなら VERIFY_ALLOW_REMOTE_DB にそのホスト名を入れる）'
  fi
}

if wants backend; then
  blocker="$(db_blocker)"
  if [[ -n "$blocker" ]]; then
    skipped+=("backend: $blocker")
  else
    (
      cd backend
      unformatted="$(gofmt -l .)"
      if [[ -n "$unformatted" ]]; then printf 'gofmt で整えていないファイル:\n%s\n' "$unformatted"; exit 1; fi
      "$go_bin" vet ./... && "$go_bin" test -race -count=1 -v ./...
    ) >"$log" 2>&1
    code=$?
    if [[ $code -eq 0 ]] && grep -qE '^[[:space:]]*--- SKIP' "$log"; then
      printf 'スキップされたテストがある（DB の設定などを確かめる）\n' >>"$log"; code=1
    fi
    record backend "$code"
  fi
fi

if wants frontend; then
  # Compose の frontend は node_modules を空のフォルダーとしてホストに作る。中身（vitest）があるかで見る
  if [[ ! -x frontend/node_modules/.bin/vitest ]]; then
    skipped+=("frontend: frontend/node_modules に依存が入っていない（npm ci を、スクラッチのコピーで行う）")
  else
    ( cd frontend && CI=true npm test && npm run build && npm run typecheck ) >"$log" 2>&1
    record frontend $?
  fi
fi

if wants e2e; then
  blocker="$(db_blocker)"
  if [[ -n "$blocker" ]]; then
    skipped+=("e2e: $blocker")
  elif [[ ! -x frontend/node_modules/.bin/playwright ]]; then
    skipped+=("e2e: frontend/node_modules に依存が入っていない（cd frontend && npm ci）")
  elif ! ( cd frontend && node -e 'process.exit(require("node:fs").existsSync(require("@playwright/test").chromium.executablePath()) ? 0 : 1)' ) >/dev/null 2>&1; then
    skipped+=("e2e: Chromium が無い（開発コンテナなら bash .devcontainer/install-playwright.sh）")
  else
    ( cd frontend && CI=true E2E_API_COMMAND="${E2E_API_COMMAND:-$go_bin run . e2e-server}" npm run test:e2e ) >"$log" 2>&1
    record e2e $?
  fi
fi

if wants lint; then
  ( scripts/check-versions.sh && docker compose --env-file /dev/null config --quiet ) >"$log" 2>&1
  record lint $?
fi

printf '\n== 結果 ==\n'
for x in "${passed[@]:-}"; do [[ -n "$x" ]] && printf '合格    %s\n' "$x"; done
for x in "${failed[@]:-}"; do [[ -n "$x" ]] && printf '失敗    %s\n' "$x"; done
for x in "${skipped[@]:-}"; do [[ -n "$x" ]] && printf '未実行  %s\n' "$x"; done
[[ ${#failed[@]} -eq 0 ]] || exit 1
[[ ${#skipped[@]} -eq 0 ]] || exit 2
exit 0
