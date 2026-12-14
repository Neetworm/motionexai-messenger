# Security and known limitations

## Required controls

- Resolve the authenticated actor, active membership, tenant, role, and scope on the server. Never trust client-supplied authorization claims or tenant identifiers.
- Keep PostgreSQL Row-Level Security enabled and forced where configured, establish tenant context transaction-locally, and preserve the restricted runtime/migrator role split.
- Recheck authorization for REST, Socket.IO subscriptions and events, search, files, notifications, background jobs, and resource deep links. Revoke protected access after membership, scope, or resource status changes.
- Private channels require explicit participation. Owner/admin status does not grant private conversation access by itself.
- Keep real credentials in protected local configuration. Never log or commit environment values, tokens, signing material, or storage credentials. Frontend `NEXT_PUBLIC_*` values are public and embedded at build time; never put secrets there.
- Persist domain changes and related notification/outbox records atomically. A notification insertion failure must roll back its source mutation.

## Verification and operational state

The accepted O-14R verification recorded PostgreSQL-backed coverage for tenant/resource authorization, membership lifecycle, conditional access, notification scope changes, archived resources, manager transfer, and owner/admin versus employee policy. It also verified migration 14 on isolated fresh and upgrade databases and checked that the local launcher fails closed when its configured database identity or migration ledger is wrong.

The local owner confirmed sign-in and preservation of existing workspace/data after the controlled migration-14 promotion on 14 December 2026. This is local pilot acceptance, not an independent production security certification.

## Known limitations

- **R-059 remains unresolved.** Reuse of an older LiveKit JWT against a retired room was observed. Do not claim immediate token invalidation or complete meeting-media security.
- **R-086 unread aggregation scales with authorized history.** Authorization filtering is database-side and exact; the measured synthetic workload's unread query rose to 166 ms p50 at 2,000 records. Do not cap history or weaken authorization to improve latency.
- `CoreOnly` startup verifies API/web readiness prerequisites but does not establish LiveKit readiness or meeting media availability.
- The repository is an accepted local pilot. Production identity hardening, hosting, operational monitoring, data-retention decisions, and deployment security review remain separate work.

See [Architecture](ARCHITECTURE.md), [local operations](LOCAL_DEVELOPMENT.md), and [testing](TESTING.md) for the enforced boundaries and verification commands.
