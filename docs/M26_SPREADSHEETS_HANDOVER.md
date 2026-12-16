# M26 Collaborative Spreadsheets Handover

Module 26 is implemented as a native feature of the existing MotionexAI workspace. It includes the additive PostgreSQL migration, secure owner/editor/viewer sharing, versioned persistent cells, idempotent edits, durable outbox publication, notifications, the shared TypeScript contract, production API adapter, and the reviewed spreadsheet presentation integrated into the existing shell.

The authenticated sidebar exposes **Spreadsheets**. Owned and shared documents appear in the library; the editor supports text and numeric input, stale-write recovery, viewer permissions, collaborator management, reconnect reconciliation, and unsaved-change protection. Notification navigation opens a document through the normal authorized snapshot route. The spreadsheet ID is not stored in browser history.

Public imports:

- Contracts: `@motionexai/contracts`
- Production API adapter and hook: `@/lib/spreadsheets-api`
- Integrated component: `@/components/spreadsheets` (`SpreadsheetsWorkspace`, `WorkspaceProps`)

See [M26_SPREADSHEETS_API.md](M26_SPREADSHEETS_API.md) for signatures, route and realtime payloads, error behavior, limits, authorization, and delivery guarantees. See [M26_INTEGRATION_REPORT.md](M26_INTEGRATION_REPORT.md) for verification results, database boundary, limitations, and the complete changed-file inventory.

No production deployment or migration was performed. M26 migration 15 was verified on isolated databases only. The protected configured database remains untouched; its observed migration level (5 of 15) differs from the accepted handover note (14), and the discrepancy remains unresolved pending owner review.

Known limits: one 200 by 26 worksheet; no formulas, formatting, charts, presence, public links, external guests, import/export, or additional tabs. Server outbox publication is durable, while Socket.IO client delivery remains best-effort with snapshot recovery after reconnect and revision gaps. The optimized web build reported the existing non-blocking `react-hooks` ESLint plugin conflict. No manual browser/OIDC session was run.