# ShopOrder

[![CI](https://github.com/Starlight-Tree/ShopOrder/actions/workflows/ci.yml/badge.svg)](https://github.com/Starlight-Tree/ShopOrder/actions/workflows/ci.yml)

English | [日本語](README.ja.md)

A fictional ordering and delivery app (UI in Japanese) for "Oasis Coffee" (オアシス珈琲), a 12-store café chain on the planet Zahard (Go, Next.js, Postgres 17, Docker Compose). Customers order on screen or in chat, stores run a prep board and stock, and managers read analytics. Stores, people, the currency "lumi" and all data are made up; payment and the chat model are mocks.

| Menu: drinks, food and beans for the chosen store |
|---|
| <a href="docs/screenshots/01-menu.jpg"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/01-menu-dark.jpg"><img alt="Menu: drinks, food and beans for the chosen store" src="docs/screenshots/01-menu.jpg"></picture></a> |

| Prep board (store staff) | Manager analytics |
|---|---|
| <a href="docs/screenshots/04-staff-board.jpg"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/04-staff-board-dark.jpg"><img alt="Prep board: orders by stage; a paid order waiting over 10 minutes is highlighted" src="docs/screenshots/04-staff-board.jpg"></picture></a> | <a href="docs/screenshots/06-manager-overview.jpg"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/06-manager-overview-dark.jpg"><img alt="Overview: today's sales, orders and average ticket, and a 28-day sales line" src="docs/screenshots/06-manager-overview.jpg"></picture></a> |

## Features

- **Ordering:** choose a store, fill the cart, confirm, pay (mock) and follow the order, for store pickup or delivery.
- **Store screens:** a prep board and stock for the signed-in store, plus dispatch and courier screens for delivery (zones, time slots, a PIN at hand-over).
- **No double selling:** stock is an append-only ledger; confirming an order reserves it, and unpaid reservations are released after 15 minutes ([ADR 0004](docs/decisions/0004-inventory-ledger-and-reservation.md)).
- **Chat ordering:** the assistant can draft a cart, for store pickup or delivery, but never confirms or pays ([ADR 0003](docs/decisions/0003-chat-never-confirms-orders.md)).
- **Notices and order messages:** in-app notices when an order moves, and a message thread per order between the customer, the store and the courier.
- **Manager analytics:** sales, products, time of day, stock, delivery and customers (RFM, cohorts), from 90 days of generated history ([docs/metrics.md](docs/metrics.md)). Only all-store managers can open one customer's orders, under a pseudonymous ID and with a reason; every view is logged.
- **Permissions:** the API checks store and role on every request; another store's data is a 404.
- **Mock first:** payment, delivery and the chat model are swappable, and real ones need explicit approval ([ADR 0005](docs/decisions/0005-mock-first-providers.md)).

## Development approach

**AI-assisted development under written rules, with ADRs and tests.**

- **Rules for the AI:** [CLAUDE.md](CLAUDE.md) lists what needs approval (commits, pushes, real APIs), and the hooks in `.claude/hooks/` reject risky commands.
- **Design decisions:** choices with alternatives are recorded as ADRs ([docs/decisions/](docs/decisions/README.md)).
- **Verification:** Go tests on a throwaway Postgres, browser E2E (Playwright), and chat evaluations that need no real API ([evals/README.md](evals/README.md)).

## Quick start

Docker is required. On a new machine (empty DB), run `migrate` and `seed` once; `up` does not start them.

```bash
docker compose up -d db
docker compose run --rm migrate         # numbered SQL migrations
docker compose run --rm --build seed    # dummy stores, menu, stock and demo staff
docker compose up -d --build
```

Open <http://localhost:3410> (API health: <http://localhost:8410/health>). Customers need no login in development. The demo accounts are local only and all dummy; both use the password `oasis-demo-pass`.

| Role | Sign-in page | Email |
|---|---|---|
| Store staff | <http://localhost:3410/staff/login> | `staff-residential-main@oasis-cafe.example` |
| Manager | <http://localhost:3410/manager/login> | `manager@oasis-cafe.example` |

The manager console shows past sales only after you load the demo history, which resets the demo data: `docker compose run --rm seed seed --reset --history` (add `--delivery` for delivery analytics; see [docs/development.md](docs/development.md)).

Development happens in the dev container (`.devcontainer/`, "Reopen in Container" in VS Code). Inside it, `scripts/dev.sh` serves the same screens at <http://localhost:3400>. An existing DB and the tests are covered in [docs/development.md](docs/development.md).

## How it works

```mermaid
flowchart LR
    AI["AI assistant<br/>(mock model)"] -->|"drafts the cart only"| C["Cart"]
    C -->|"confirm button<br/>on the screen"| P["Order placed,<br/>stock reserved"]
    P -->|"pay (mock)"| S["Store accepts<br/>and prepares"]
    P -.->|"unpaid for<br/>15 minutes"| X["Cancelled,<br/>stock released"]
    S --> H["Hand-over<br/>at the store"]
    S --> D["Delivery<br/>(courier, PIN)"]
```

Confirming an order reserves its stock in the same database transaction, so two orders cannot take the same stock. The worker cancels an order left unpaid for 15 minutes and releases the stock. The assistant can fill the cart and show a confirmation card, but only the button on the screen places the order. Details: [docs/order-flow.md](docs/order-flow.md) and [docs/chat.md](docs/chat.md) (both in Japanese).

## Architecture

```mermaid
flowchart LR
    B[Browser] --> F["Next.js<br/>frontend (:3410)"]
    F -->|"called from the server side"| A["Go API<br/>backend (:8410)"]
    A --> DB[("Postgres 17")]
    W["worker<br/>(same image as the API)"] --> DB
```

Docker Compose runs the database, the API, the worker and the UI; there is no production deployment. The browser never calls the API directly; the server side of the UI does ([docs/api.md](docs/api.md)). Staff and managers sign in separately. Details: [docs/architecture.md](docs/architecture.md).

## Documentation

The documents are in Japanese.

### Start here

| Document | Contents |
|---|---|
| [docs/roadmap.md](docs/roadmap.md) | Phases P0 to P6 and their status |
| [docs/development.md](docs/development.md) | Dev container, tests, migrations, demo data |

### Planning and requirements

| Document | Contents |
|---|---|
| [docs/world.md](docs/world.md) | The fictional world: stores, menu, prices (source of truth) |
| [docs/requirements.md](docs/requirements.md) | Roles, scope, open questions |

### Design

| Document | Contents |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Structure, authentication, stack, personal data |
| [docs/data-model.md](docs/data-model.md) | Tables and constraints |
| [docs/order-flow.md](docs/order-flow.md) | Order states, stock reservation, delivery rules, notices |
| [docs/chat.md](docs/chat.md) | Chat ordering: tools, safety, evaluation |
| [docs/analytics.md](docs/analytics.md) | Analytics screens and handling of customer data |
| [docs/metrics.md](docs/metrics.md) | Metric definitions |
| [docs/api.md](docs/api.md) | The API contract between the UI and the backend |
| [docs/decisions/](docs/decisions/README.md) | Architecture decision records |
| [CLAUDE.md](CLAUDE.md) | Rules for AI coding agents |

### Verification and records

| Document | Contents |
|---|---|
| [evals/README.md](evals/README.md) | Chat evaluation, run without a real API |
| [docs/go-migration.md](docs/go-migration.md) | The move of the API from Python to Go: scope and how it was checked |

## About this repository

A personal project published as a portfolio. It contains no secrets such as API keys (`.env` is outside Git).

## License

[MIT](LICENSE)
