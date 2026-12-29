# 開発コンテナのイメージ。Docker の CLI と Compose（docker compose のプラグイン）、psql、curl・ca-certificates を足す。
# Python・Node・Go は devcontainer.json の features が入れる。git・sudo は、ベースのイメージにある。
# ログイン情報はイメージに含めない（Claude Code は専用の名前付きボリューム。.devcontainer/docker-compose.yml）。
# Docker の CLI は Debian 13 のパッケージで、ソケットもデーモンも含まない。dev は Docker に繋がない（ホストのソケットも、プロキシも渡さない）。
# 使うのは、デーモンの要らない `docker compose config`（scripts/verify.sh の lint 段。Compose の構文の検査）だけ。
# Docker-outside-of-Docker の feature は使わない（ホストのソケットを dev にマウントするため）。
# postgresql-client は、db（Postgres 17）を覗くための psql。scripts/dev.sh も、DB が空かどうかを psql で見る。
FROM mcr.microsoft.com/devcontainers/base:trixie@sha256:41ff7ce12ec45f2704f27a6e091831186ad922ec8112e6339425bfefdf5a70f9

RUN export DEBIAN_FRONTEND=noninteractive \
    && apt-get update -y \
    && apt-get install -y --no-install-recommends docker-cli docker-compose postgresql-client curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && docker --version \
    && docker compose version \
    && psql --version

# E2E（frontend/e2e/、Playwright）の Chromium に要るライブラリーとフォント。一覧は DocuNavi の .devcontainer/Dockerfile から写し、
# ヘッドレスなので要らない xvfb と、xfonts-scalable・fonts-tlwg-loma-otf を除いた（`playwright install-deps chromium` との照合はしていない）。
# 版（@playwright/test 1.64.1）を上げるときは、足りないライブラリーが無いか、Chromium の起動で確かめる。
# Chromium 本体は、ここでは入れない（ボリュームが ~/.cache/ms-playwright を覆うため）。postCreateCommand の install-playwright.sh が取得する。
RUN export DEBIAN_FRONTEND=noninteractive \
    && apt-get update -y \
    && apt-get install -y --no-install-recommends \
        fonts-noto-color-emoji fonts-unifont fonts-liberation fonts-ipafont-gothic fonts-wqy-zenhei fonts-freefont-ttf \
        libfontconfig1 libfreetype6 \
        libasound2t64 libatk-bridge2.0-0t64 libatk1.0-0t64 libatspi2.0-0t64 libcairo2 libcups2t64 libdbus-1-3 \
        libdrm2 libgbm1 libglib2.0-0t64 libnspr4 libnss3 libpango-1.0-0 libx11-6 libxcb1 libxcomposite1 \
        libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 \
    && rm -rf /var/lib/apt/lists/*

# テスト用の PostgreSQL のサーバー。scripts/with-test-services.sh が、テストの間だけ起動する（常に動く DB は作らない）。
# 版は 17（Debian 13 の標準。開発用の db と同じ）。既定のクラスターは作らせない（create_main_cluster）。
RUN export DEBIAN_FRONTEND=noninteractive \
    && apt-get update -y \
    && apt-get install -y --no-install-recommends postgresql-common \
    && sed -i 's/^#create_main_cluster .*/create_main_cluster = false/' /etc/postgresql-common/createcluster.conf \
    && grep -qx 'create_main_cluster = false' /etc/postgresql-common/createcluster.conf \
    && apt-get install -y --no-install-recommends postgresql-17 \
    && rm -rf /var/lib/apt/lists/* \
    && /usr/lib/postgresql/17/bin/initdb --version
