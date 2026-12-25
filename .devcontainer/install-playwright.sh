#!/usr/bin/env bash
# E2E（frontend/e2e/）が使う Chromium を取得し、起動を確かめる（コンテナの作成時に postCreateCommand から呼ぶ。JobNavi の同名のスクリプトと同じ形）。
#
# 版は frontend/package.json の @playwright/test から読む（別の版だと Chromium のリビジョンが合わず、E2E が起動しない）。
# Chromium に要るライブラリーとフォントは、イメージに入れてある（.devcontainer/Dockerfile。apt は使わない）。
# 本体は ~/.cache/ms-playwright（名前付きボリューム shoporder-playwright-browsers）に入るので、作り直しても取得し直さない（取得済みの版なら、何もしない）。
# 失敗してもコンテナは使える（E2E が流せないだけ）。直したら再実行する: bash .devcontainer/install-playwright.sh
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1
BROWSERS_DIR="$HOME/.cache/ms-playwright"

fail() {
  echo "エラー: Chromium の導入に失敗しました: $1" >&2
  echo "  E2E は流せません。直して再実行: bash .devcontainer/install-playwright.sh" >&2
  exit 1
}

command -v npx >/dev/null 2>&1 || fail "npx が見つかりません（node の feature が入っていない可能性があります）"
version="$(node -p 'require("./frontend/package.json").devDependencies["@playwright/test"]')" || fail "frontend/package.json から版を読めません"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "@playwright/test の版が固定されていません（$version）"

# 新規作成直後のボリュームは root 所有で、親の ~/.cache も root 所有で作られることがある
sudo mkdir -p "$BROWSERS_DIR" && sudo chown "$(id -u):$(id -g)" "$HOME/.cache" && sudo chown -R "$(id -u):$(id -g)" "$BROWSERS_DIR" || fail "ボリュームの所有者を変えられません"
# frontend の外（ホームの下）で流す。依存（npm ci）が入る前でも動き、作業ツリーに何も書かない
(cd "$HOME" && PLAYWRIGHT_BROWSERS_PATH="$BROWSERS_DIR" npx -y "playwright@${version}" install chromium) || fail "取得に失敗しました（ネットワークかボリュームの権限を確かめる）"

# 画面なしで流すので、headless 用の本体を起動してみる。共有ライブラリーが足りないときも、ここで分かる
shell="$(ls -d "$BROWSERS_DIR"/chromium_headless_shell-*/chrome-*/* 2>/dev/null | grep -E '/(chrome-)?headless[-_]shell$' | sort -V | tail -n 1)"
[[ -n "$shell" ]] || fail "実行ファイルが見つかりません（$BROWSERS_DIR）"
out="$("$shell" --version 2>&1)" || fail "起動しません（ライブラリーの不足なら .devcontainer/Dockerfile の一覧を確かめる）: $out"
echo "E2E の Chromium を確認しました（playwright@${version}、${out}）。"
