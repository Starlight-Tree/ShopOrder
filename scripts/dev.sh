#!/usr/bin/env bash
# 手元でアプリを動かす。開発コンテナの中で実行する: scripts/dev.sh → http://localhost:3400（止めるときは Ctrl+C）
#
# API（8400）・worker・画面（3400。next dev）を、開発コンテナの中のプロセスとして起動する。どれか 1 つが止まると、残りも止めて終わる。
# DB は別のコンテナ（db）で、開発コンテナを開くと起動している。
#
# 起動のたびに、未適用のマイグレーションを流す。ダミーデータ（seed）は、DB が空（店が 1 件も無い）のときだけ入れる。
# seed は、流すたびにスタッフのパスワード・価格・レシピを既定に書き直すので、毎回は流さない（入れ直し方は docs/development.md の「ダミーデータ」）。
# 画面は、保存すると next dev が反映する。Go は、scripts/dev.sh watch なら、保存すると Air がビルドして API と worker を入れ替える。
# 引数なしは、Go を直したら起動し直す。マイグレーションを足したときは、どちらも起動し直す。
#
# 設定: DATABASE_URL と、.env で変えられる値（DELIVERY_MOCK_AUTOPILOT など）は、開発コンテナの環境変数から受け取る
# （.devcontainer/docker-compose.yml の dev）。下で export する固定の値は、ルートの docker-compose.yml の api・worker・frontend と同じ。
# 変えるときは、両方を直す。
set -euo pipefail
cd "$(dirname "$0")/.."
mode="${1:-}"
case "$mode" in
  "" | watch) ;;
  *)
    echo "使い方: scripts/dev.sh [watch]" >&2
    exit 2
    ;;
esac

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL がありません。開発コンテナ（.devcontainer/）の中で実行してください。" >&2
  exit 1
fi
if [ ! -x frontend/node_modules/.bin/next ]; then
  echo "frontend/node_modules に依存が入っていません。先に流す: cd frontend && npm ci" >&2
  exit 1
fi

work="$(mktemp -d)"
pgids=() # 起動したプロセスのグループ。子（npm → next など）も残さないよう、グループごと止める
cleanup() {
  trap - EXIT INT TERM
  for pgid in "${pgids[@]:-}"; do
    [ -n "$pgid" ] && kill -- "-$pgid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# watch が使う Air。版を固定する。入っていれば取得しない（取得は、開発コンテナを作り直したあとの 1 回だけ。2 回目からは、回線が無くても起動できる）
air="$(go env GOPATH)/bin/air"
if [ "$mode" = watch ] && ! grep -qF 'github.com/air-verse/air	v1.67.5' <<< "$(go version -m "$air" 2> /dev/null)"; then
  GOBIN="${air%/*}" go install github.com/air-verse/air@v1.67.5
fi

# API をビルドする（migrate・seed・worker も、同じバイナリのサブコマンド）。イメージ（backend/Dockerfile）と同じく、CGo なし
(cd backend && CGO_ENABLED=0 go build -o "$work/api" .)

# DB の準備。migrate は、未適用が無ければ何もしない
(cd backend && "$work/api" migrate)
stores="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tAc 'SELECT count(*) FROM stores')"
if [ "$stores" = 0 ]; then
  echo "DB が空なので、ダミーデータを入れます（店・メニュー・在庫・デモのスタッフ）。"
  (cd backend && DEMO_DATA=allow "$work/api" seed)
  echo "店長の画面に過去の推移を出すには、履歴つきで入れ直します（docs/development.md の「ダミーデータ」）。"
fi

# API と worker（期限切れの注文の取り消し・夜間の在庫の照合・保存期間を過ぎた会話の削除）は、同じバイナリなので、まとめて動かす。
# どちらかが止まったら、残りも止める。開発の便宜の設定（ログインなしの顧客・営業時間を見ない）は、APP_ENV が development / test のときだけ通る
cat > "$work/run" << RUN
#!/usr/bin/env bash
export DB_ROLE=shop_order_app
"$work/api" worker &
APP_ENV=development AUTH_MODE=dev ORDER_HOURS_CHECK=off \
  CORS_ORIGINS=http://localhost:3400 TRUSTED_PROXY_HOPS=1 PORT=8400 "$work/api" &
wait -n
kill 0
RUN
chmod +x "$work/run"
(
  cd backend
  if [ "$mode" = watch ]; then
    # Air が backend/ の .go を見張り、ビルドして入れ替える（設定は scripts/air.toml）。ビルドのエラーは、ここに出る
    exec setsid "$air" -c ../scripts/air.toml --tmp_dir "$work/air" \
      --build.cmd "env CGO_ENABLED=0 go build -buildvcs=false -ldflags=-w -o $work/api ." --build.entrypoint "$work/run"
  fi
  exec setsid "$work/run"
) &
pgids+=("$!")

# 画面（next dev）。API は、画面のサーバー側から呼ぶ
(
  cd frontend
  export API_BASE_URL=http://127.0.0.1:8400
  exec setsid npm run dev -- --hostname 0.0.0.0 --port 3400
) &
pgids+=("$!")

echo "http://localhost:3400 を開いてください（API の死活確認: http://localhost:8400/health）。止めるときは Ctrl+C。"
[ "$mode" != watch ] || echo "Go と画面は、保存すると入れ替わります。マイグレーションを足したときは、起動し直してください。"
# どれか 1 つが止まったら、残りも止めて終わる
code=0
wait -n || code=$?
echo "プロセスが 1 つ止まりました（終了コード $code）。残りも止めます。" >&2
exit 1
