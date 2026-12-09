# O-13C Performance and Security Report

Date: 2026-12-09  
Scope: isolated O-12 test database `motionexai_test_o12_20261207_a1b2c3d4`; no production/demo database or object-storage writes.

## O-13A preservation and runtime

Garvit confirmed after the controlled O-13A restart that authentication succeeds, the intended workspace loads, and previous data remains. `O13A_CHECKPOINT.zip` is a local recoverable checkpoint containing only `O13A_REPORT.md` and the four completed O-13A source/test files. It excludes runtime credentials, browser probes, logs, and unrelated working-tree changes.

The pilot was left running. Final local probes returned web `200`, API health `200`, and unauthenticated messaging `401`. No restart was performed for this assignment.

## Method

- Ran the same bounded 40-message workload at concurrency 1, 4, and 8 against unique synthetic fixtures in the approved `motionexai_test_` database. Ran the full sequence twice after correcting the diagnostic harness to drain the notification worker's 50-job batches.
- Measured direct `MessagingService.send` acknowledgement separately from HTTP controller/guard acknowledgement. HTTP sends used the real `TenantGuard` and messaging controller in the test server. A separate Socket.IO check subscribed a synthetic recipient and measured actual `message:created` arrival for 40 persisted sends.
- Instrumented authorization (`currentActor`), the tenant advisory-lock call, guard duration, tenant transaction duration, Prisma query durations, and sampled `pg_stat_activity` every 20 ms. SQL parameters and payloads were not logged.
- Compared paired `SessionService.validate` calls with and without a client network context. This estimates conditional-access overhead; it is not a production browser timing.
- Timed recipient notification processing separately from enqueue/recipient resolution during message persistence.
- Recorded test-process CPU/RSS during each workload. A later, read-only Docker stats snapshot contextualizes container CPU/memory, but is not a per-run database resource profile.

## Measurements

Each cell is p50 / p95. Throughput is workload messages per elapsed second. Repeated service and HTTP measurements show normal local variation; they are not a controlled O-10R comparison.

| Path | Concurrency | Ack p50/p95 (ms) | 40-message throughput | Authorization p50/p95 (ms) | Tenant-lock call p50/p95 (ms) | Tenant transaction p50/p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Direct service, run 1 | 1 | 37.0 / 49.8 | 25.81/s | 6.4 / 9.3 | 1.7 / 2.7 | not instrumented |
| Direct service, run 1 | 4 | 93.8 / 2,128.8 | 10.85/s | 54.4 / 132.6 | 48.3 / 126.1 | not instrumented |
| Direct service, run 1 | 8 | 203.8 / 2,185.4 | 10.98/s | 140.6 / 280.7 | 135.0 / 275.7 | not instrumented |
| Direct service, run 2 | 1 | 42.7 / 55.3 | 22.63/s | 7.3 / 9.5 | 1.9 / 2.9 | 42.7 / 55.3 |
| Direct service, run 2 | 4 | 102.7 / 2,112.1 | 10.90/s | 55.7 / 136.2 | 48.5 / 129.6 | 102.7 / 2,112.1 |
| Direct service, run 2 | 8 | 166.2 / 2,192.7 | 11.34/s | 124.0 / 251.6 | 118.8 / 245.9 | 166.2 / 2,192.7 |
| HTTP controller, run 1 | 1 | 78.8 / 120.0 | 11.47/s | 6.9 / 9.6 | 1.9 / 3.1 | not instrumented |
| HTTP controller, run 1 | 4 | 175.5 / 276.7 | 16.42/s | 69.2 / 123.2 | 64.4 / 118.0 | not instrumented |
| HTTP controller, run 1 | 8 | 309.7 / 445.1 | 17.98/s | 168.4 / 252.7 | 162.1 / 247.5 | not instrumented |
| HTTP controller, run 2 | 1 | 84.4 / 124.2 | 11.31/s | 7.1 / 10.3 | 1.9 / 3.0 | 20.8 / 52.8 |
| HTTP controller, run 2 | 4 | 154.8 / 215.8 | 19.19/s | 64.4 / 98.0 | 59.4 / 91.8 | 43.4 / 118.9 |
| HTTP controller, run 2 | 8 | 329.7 / 476.0 | 17.03/s | 173.6 / 262.5 | 168.6 / 257.6 | 83.6 / 261.9 |

### Component evidence

- **Authorization and tenant serialization path:** direct-service authorization p50 rose from about 6–7 ms at concurrency 1 to 124–141 ms at concurrency 8. The `lockTenant` call rose from about 2 ms to 119–162 ms p50 across runs. For HTTP concurrency 8, `currentActor` was 168–174 ms p50 and `TenantGuard` was 101–111 ms p50. This identifies the tenant authorization/transaction path as the dominant measured latency contributor under contention.
- **Lock-wait attribution limit:** sampled PostgreSQL app connections peaked at 8 for the direct/HTTP workload and 9 with Socket.IO active. The 20 ms `pg_stat_activity` sampler saw zero advisory-lock waiters. The measured `lockTenant` method duration includes Prisma/driver and connection scheduling as well as the database call, so it does **not** prove that the entire increase is PostgreSQL advisory-lock wait. No direct Prisma pool-queue metric was available. Pool wait versus lock wait remains unresolved.
- **Database statement duration:** message/conversation, outbox, notification, conditional-access, membership, and organization query categories generally measured 1–3 ms p95; individual outbox reads/updates reached 10 ms p95 in the socket delivery phase. This does not capture transaction setup/queueing or time between statements.
- **Conditional access:** 20 paired session checks measured p50 2.3–2.5 ms without network context versus 17.2–18.6 ms with context, a paired p50 delta of about 15–16 ms. In the HTTP c8 run, conditional-access SQL remained about 1–3 ms p95. Enforcement remains active.
- **Recipient resolution and notification fan-out:** enqueue notification queries during message send were about 1–4 ms p95. For each 120-message direct-service or HTTP batch, 120 recipient jobs were created and all 120 reached `ready` after three batches. Processing took 3.06–3.62 s (about 25–30 ms per job). A separate 40-message socket phase produced and readied 40/40 recipient jobs in 0.99–1.40 s (about 25–35 ms per job). This is worker fan-out time, distinct from message acknowledgement and Socket.IO delivery.
- **Durable persistence:** message and outbox writes remained in the same transaction. Their measured individual SQL calls were usually around 1–3 ms p95. No production changes were made to persistence, outbox, authorization, notification producers, or schemas.
- **Actual recipient delivery:** the synthetic subscribed Socket.IO recipient received 40/40 persisted messages. In the repeated phase, HTTP ack was 306 ms p50 / 483 ms p95; request-to-event was 1,503 / 1,928 ms; event after ack was 1,207 / 1,547 ms. In the first completed phase event-after-ack was 2,651 / 2,743 ms, showing local run variability. These are real local Socket.IO delivery times, not HTTP ack times. The dispatcher polls every 500 ms, processes up to 50 events in sequence, and rechecks each recipient before emitting; the observed delivery interval also includes its per-event DB work.
- **CPU and memory:** the test process used roughly 0.9–1.3 CPU seconds during direct-service 40-message runs and 1.8–2.7 CPU seconds during HTTP runs. RSS deltas varied with garbage collection and are not reliable as a steady-state memory measure. A read-only post-workload Docker snapshot showed PostgreSQL at 0.55% CPU / 89.69 MiB, Redis at 0.47% / 13.01 MiB, and Keycloak at 0.25% / 529.5 MiB; it is not a sampled peak during each workload.

## Diagnosis and decision

The repeatable deterioration is concentrated in the authorization/tenant transaction path: the tenant lock call and `currentActor` duration grow with same-tenant concurrency while observed SQL statement times stay short. Long-tail full-send transactions reached about 2.1–2.2 seconds at concurrency 4 and 8. HTTP controller overhead and conditional-access checks add work, but conditional-access SQL itself was short. Notification processing and outbox delivery are separate, measurable post-ack paths.

No production optimization was made. The available evidence cannot distinguish database advisory-lock waiting from Prisma pool/driver scheduling with enough precision to justify changing lock semantics. Removing or weakening tenant locks could break membership-revocation ordering and transaction correctness. A next diagnostic should expose per-connection pool acquisition/transaction phases and sample PostgreSQL wait events at a finer interval under identical load. Only after that should a design preserving revocation serialization be considered.

The O-13A historical c8 results (197–213 ms p50, 2,349–2,740 ms p95, 9.2–10.3 messages/s) and these runs are not used to claim a controlled improvement or an O-10R comparison: the current repetitions have variability and no O-10R equivalent condition was established.

## Targeted verification

- Performance diagnostic: passed twice after fixing the test harness to drain all notification batches. The first harness attempt failed its 120-ready-jobs assertion because the processor intentionally handles at most 50 jobs per batch; the harness was corrected and both full repeats passed.
- Messaging persistence/private-conversation authorization: passed.
- Messaging Socket.IO delivery/history and membership-suspension revocation: passed when run with the fixture setup that starts its gateway. An earlier filtered invocation omitted that setup and failed to connect; the corrected targeted invocation passed both checks.
- Membership active/suspended/revoked transition, bound-session termination, and no reactivation of terminal revocation: passed.
- Conditional-access defaults, owner lockout/concurrent policy updates, policy enforcement/forwarding protection, and idle socket revocation checks: passed (4 targeted cases).
- Not run: broad regression suite, builds, migrations, or tests against demo databases. No migration was applied.

## R-059 remains unresolved

An old LiveKit JWT was observed reconnecting to an isolated **retired room** and recreating that retired room. This establishes that token reuse can access/recreate the old room during its validity window; no immediate JWT invalidation is claimed. The separately named active replacement meeting room is a different room. The observation did **not** establish that the old token joined or accessed that active replacement meeting. Retired-room cleanup remains durable and security-driven, but does not by itself revoke an already issued JWT.

## O-13C changed-file inventory

- `apps/api/src/messaging/__tests__/messaging.postgres.test.ts` — isolated diagnostic instrumentation and workload only; no runtime source changes.
- `O13C_PERFORMANCE_REPORT.md` — this report.
- `O13C_SANITIZED_SOURCE_DELTA.zip` — contains only the two files above; excludes credentials, runtime configuration, browser probes, logs, and unrelated changes.
