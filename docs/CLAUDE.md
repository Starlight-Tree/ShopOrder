# docs/

Which doc is canonical for what. State each fact in one doc only; link to it from the others. Rules for editing docs: [.claude/rules/docs.md](../.claude/rules/docs.md).

| Doc | Canonical for |
|---|---|
| [world.md](world.md) | Setting, stores, menu, prices (ルミ), delivery settings. Categories 「資料」「決定」「新設」. Conflicts between source materials |
| [requirements.md](requirements.md) | Who does what; scope (MVP / later / not doing); rules to keep; open questions (with defaults) |
| [architecture.md](architecture.md) | Structure, auth, provider swap points, stack, map of reused code, personal data |
| [data-model.md](data-model.md) | Tables and constraints |
| [order-flow.md](order-flow.md) | Order states, confirmation steps, stock reservation, delivery rules |
| [chat.md](chat.md) | Chat design (tools, safety, structure, evals). Only the on-screen button confirms |
| [development.md](development.md) | Dev procedures (tests, migrations, seeding dummy data, naming rules, DB rename procedure) |
| [analytics.md](analytics.md) | How analytics is built, its screens, handling of customer data, dummy data |
| [metrics.md](metrics.md) | Definitions of the analytics metrics (metrics dictionary). Threshold numbers live in one place: `backend/analytics_rules.go` |
| [roadmap.md](roadmap.md) | Phases (P0–P6) and status |
| [go-migration.md](go-migration.md) | Record of replacing the Python API with Go (scope, structure, how it was verified, intentional differences, rollback) |
| [decisions/](decisions/README.md) | Decisions (ADRs), one per file. Never rewrite the decision, reasons or numbers of a decided ADR; replace it with a new ADR |

## Writing

- Give numbers and status a date and how they were measured. Write 「未確認」 for anything not verified.
- Write setting values (stores, menu, prices, delivery settings) only in world.md; elsewhere, link to its section.
- Design numbers (15 minutes, 5 times, 30 days, etc.) are 「設計の既定」: make them configurable values. They are not measurements.
- After implementing, update the 「状態」 of the matching design doc. Do not repeat design promises in implementation docs.
