# CLAUDE.md

Rules for AI agents working on ShopOrder: an ordering and delivery app for 「オアシス珈琲」, a fictional 12-store coffee chain. Customers order on screen or arrange an order by chat, through to delivery; there are sales, inventory and customer analytics. All data is dummy.

Stack: Go (`backend/`; standard library + pgx), Next.js + TypeScript (`frontend/`), Postgres 17, Docker Compose. Based on JobNavi, with chat parts copied from DocuNavi ([ADR 0002](docs/decisions/0002-stack-based-on-jobnavi.md)).

## Read before implementing

- [README.md](README.md) (entry point)
- [docs/requirements.md](docs/requirements.md) (requirements), [docs/architecture.md](docs/architecture.md) (overall design), [docs/roadmap.md](docs/roadmap.md) (phases)
- [docs/world.md](docs/world.md): canonical for the setting, stores, menu, prices and delivery settings
- [docs/CLAUDE.md](docs/CLAUDE.md): which doc is canonical for what
- Per-area rules: that area's `CLAUDE.md` (this file where there is none). Path-scoped rules: `.claude/rules/`. Read-only research and review agents: `.claude/agents/`.

## Status

As of 2026-11-21 (manager analytics scope: 2026-12-26; migrations, P5 and the E2E line: 2026-12-27). Canonical per-phase status and remaining work: [docs/roadmap.md](docs/roadmap.md).

- P0 and P1: done.
- P2 (delivery), P3 (chat), P4 (analytics), P5 (notifications, contact threads, per-customer screens): merged into `main` (migrations 0001–0017).
- Screens exist for customer ordering (`/`; store pickup and delivery; delivery has address, time slot, handover PIN and progress), store staff (`/staff`: kitchen board, inventory, dispatch `/staff/dispatch`, courier `/staff/courier`) and manager analytics (`/manager`).
- Delivery screens are merged into `main`: unit tests and `scripts/verify.sh frontend lint` pass; the per-role browser check was done before the last fix.
- Chat (`/chat`): mock model only (evals: `backend/eval_test.go`). The contact AI (summary, reply draft) is mock only too.
- P6 (real LLM, real payments, public hosting) is deferred.
- E2E (Playwright) is in `frontend/e2e/`: pickup and delivery flows, chat, contact threads, per-customer screens and manager analytics. It runs in `scripts/verify.sh e2e` and the CI `e2e` job. Some visual browser checks are not done ([docs/analytics.md](docs/analytics.md) 「未確認」).

## Commands

Develop in the dev container (`.devcontainer/`; steps: [docs/development.md](docs/development.md)).

| Purpose | Command |
|---|---|
| Start (in the dev container) | `scripts/dev.sh watch`. UI <http://localhost:3400>, API health <http://localhost:8400/health>. Runs the API, the worker and the UI as processes (Ctrl+C stops all). Applies pending migrations on every start; seeds only an empty DB. With `watch`, saving Go code rebuilds and swaps the API and the worker; restart after adding a migration |
| Per-service containers (on the host; README quick start) | `docker compose up -d db` → `docker compose run --rm migrate` → `docker compose run --rm seed` → `docker compose up -d --build`. UI <http://localhost:3410>, API health <http://localhost:8410/health>. Not used for development |
| Backend tests | In the dev container: `cd backend && ../scripts/with-test-services.sh go test -race -count=1 ./...`. The wrapper runs a throwaway Postgres only while the command runs. **Without it the DB tests are skipped.** Includes the chat evals and the replay of the old Python responses |
| Backend tools | In the dev container: `cd backend && go run . migrate [--status]\|seed\|analytics-build` (`seed` needs `DEMO_DATA=allow`). On the host: `docker compose run --rm migrate\|seed` |
| Frontend checks | `cd frontend && npm ci && npm test && npm run build && npm run typecheck` (`typecheck` after `build`) |
| E2E (real browser) | In the dev container: `cd frontend && ../scripts/with-test-services.sh npm run test:e2e`. Creates its own DB on the throwaway Postgres and starts the API (8401) and UI (3401). `.devcontainer/install-playwright.sh` installs Chromium when the container is created |
| All checks | `scripts/verify.sh [backend\|frontend\|e2e\|lint\|all]`. Close to CI, not identical (differences: top of the script). Stages that cannot run are reported as 「未実行」 |
| Version consistency | `scripts/check-versions.sh` (Go and Node 24 agree across files) |
| Registered-term check | `scripts/check-sensitive-terms.sh [A..B]` (the terms are in the untracked `.git/sensitive-terms`; never display them) |

## Layout

| Path | Role | Version |
|---|---|---|
| `backend/` | API (Go), migrations (`migrations/`), seed, admin tools (subcommands of the same `api` binary), tests, chat evals | Go 1.26.10 |
| `frontend/` | UI (Next.js). The API is called from the UI's server side | Node 24 |
| `docs/` | Requirements, design, setting (`world.md`), decisions (`decisions/`) | |
| `scripts/` | dev (starts the app in the dev container), verify, check-versions, check-sensitive-terms | |
| `.claude/` | Settings, hooks, rules, agents, skills | |

Version sources: `backend/go.mod` (Go 1.26.10) and `.node-version` (24). `scripts/check-versions.sh` checks the other files against them.

## Rules

- `docs/world.md` is canonical for the setting. Do not restate store, menu, price or delivery values in other docs or code (the seed copies from world.md). Mark any setting absent from the source material as 「新設」; never write it as fact. The currency is ルミ, an integer; never write 「円」.
- The chat AI never confirms an order, pays, or changes personal data without a human confirming. Never give the AI a confirm tool; only the on-screen confirm button confirms ([ADR 0003](docs/decisions/0003-chat-never-confirms-orders.md), [docs/chat.md](docs/chat.md)).
- The API checks permission on every request. Take the user, store and role from the session. Another user's order or another store's data returns 404. Customers and staff have separate accounts, sessions and cookies.
- Payment, delivery, notification and LLM providers default to mocks. Switch to a real one only after approval, by environment variable ([ADR 0005](docs/decisions/0005-mock-first-providers.md)). Real APIs, billing and external writes need approval first: state the item count, number of calls and estimated cost.
- Never read `.env`, `backups/` or `.git/sensitive-terms`. Never display, log or commit their values. Addresses, phone numbers, order contents and chat text are personal data: never log them.
- Seed dummy data only in dev or test environments, with `DEMO_DATA=allow`. Never point it at a production DB.
- Migrations: only add numbered SQL files. Never edit an applied file (its sha256 is recorded; a change stops the run). Never add `DROP` or `TRUNCATE`. Back up the DB before applying: `scripts/dev.sh` applies pending migrations on start, so after adding one, back up on the host before starting it.
- Never edit `backend/go.sum` by hand; regenerate it with `go mod tidy`. Ask before adding a dependency.
- Money and quantities are integers. Inventory is an append-only ledger plus a balance; stock is reserved at order confirmation with a conditional UPDATE ([ADR 0004](docs/decisions/0004-inventory-ledger-and-reservation.md)).
- Error bodies are fixed strings. Never put exception text or server paths in an API response.
- Ports are 3400 (UI) and 8400 (API) for `scripts/dev.sh`, so the app can run alongside JobNavi (3200/8200) and DocuNavi (3000). Do not change them. The per-service containers in `docker-compose.yml` use 3410 (UI) and 8410 (API). E2E uses 3401 (UI) and 8401 (API).
- After a change, run the tests for what you touched before reporting. Never report something unverified as verified.

## Operations that need approval

This table is canonical. An approval covers only that operation, not the next one. Never delegate these to subagents ([.claude/rules/parallel-work.md](.claude/rules/parallel-work.md)).

| Operation | Approval | Enforced by |
|---|---|---|
| Commit | Required; show `git diff --staged` first. Never use `--no-verify` | Approval: prose. `guard-git-write.py` denies `--no-verify` and secrets |
| `git add -A` / `git add .` | Never; name the paths | `guard-git-write.py` denies |
| Push, `git reset`, `git restore` | Required | `ask` in `settings.json` |
| Force push, rewriting published history | Do not, unless the user explicitly asks | `ask` and `guard-git-write.py` |
| Changes to `CLAUDE.md` or `.claude/` (rules, hooks, permissions, skills) | Required; show the diff first | `CLAUDE.md`: `ask` in `settings.json` |
| Real APIs and billing (LLM, image generation, etc.), connecting real payment or email, production DB, deploys | Required; state the item count, number of calls and estimated cost first | Prose |
| Applying migrations to a production DB | Required for each operation; back up the DB first | Prose |
| `migrate` and `seed` (`DEMO_DATA=allow`) on a dev or test DB | Not needed when the user asked for it; back up the DB first; never point at production | Prose. `seed` refuses without `DEMO_DATA` |
| Write commands of gcloud, gh, wrangler, infisical, prisma and MCP | By default do not run; show the command. Run only when the user explicitly asks, after showing it and getting approval | Hooks (`guard-cloud-cli.py`, `guard-deploy-cli.py`) and `ask` |
| Deleting files or data whose use is unknown; undoing operations | Do not, until the user explicitly says so | Prose |
| New services, languages, frameworks or DBs; changes to 「資料」 or 「決定」 in `world.md` | Required | Prose |

## Git

- Commit messages: Conventional Commits (`type(scope): imperative English summary`, subject at most 72 characters). One logical change per commit. In the body, say why and what you verified, including its limits.
- Commit directly to `main`. Stage by path. Before committing, check `git diff --staged` for unintended changes.
- Remote: GitHub `Starlight-Tree/ShopOrder` (public, `main` only). Each push needs approval (table above).
- CI: `.github/workflows/ci.yml` runs on pushes to `main` and on PRs; it calls no external API and does not deploy. Locally: `scripts/verify.sh`.

## How to work

- Edit only what the task covers. If something outside it needs changing, propose it; do not fix it yourself.
- Leave uncommitted changes alone unless asked, and keep them out of commits.
- Prefer updating an existing doc to creating a new one. Keep this file short and put detail in `docs/`. Decisions go in `docs/decisions/`, one per file.
- For any "latest trend" claim, add one line saying whether it is general knowledge or researched in this session.
- Write commands of wrangler, infisical and prisma are sent to confirmation by the hook `.claude/hooks/guard-deploy-cli.py`. If blocked, do not work around it; tell the user.

## Languages

- `CLAUDE.md` files: English, under 150 lines each.
