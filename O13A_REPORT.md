# O-13A Operational Reliability and Targeted Security Closure

Date: 2026-12-09

## Gate 1 — Restart reliability (R-084)

- Added `Start-MotionexAI-O13A.ps1`. It reads the recovered protected runtime file, requires the O-12 restricted database (`motionexai_demo_o12`) and private bucket (`motionexai-demo-o12-files`), starts Docker Desktop if needed, starts only existing core containers (no volume operations), waits for Compose health, refuses duplicate listeners, and launches `apps/api/dist/main.js` plus the built Next.js server. Logs stay in the protected runtime directory; configuration values are not printed.
- The controlled stop/restart returned API health **200**, protected messaging route **401**, and web root **200**. After the optional API refinement, one post-build reload through the same launcher returned the same three responses. The app is currently running on ports 3000 and 3001.
- **Manual acceptance passed:** Garvit confirmed authentication succeeds, the intended workspace loads, and previous data is retained after the final restart. Gate 1 is closed.

## Gate 2 — Targeted security closure

- **R-059:** The isolated O-09A PostgreSQL/LiveKit suite passed **15/15**. A real browser LiveKit SDK joined an isolated room and its replacement; after rotation, the old JWT connected again and recreated the retired room. Room rotation and durable retired-room retry/tombstone handling remain in place. The result confirms that room rotation does **not** immediately invalidate an issued LiveKit JWT; the token lifetime is 60 seconds. No immediate invalidation claim is made.
- **R-082 and conditional access:** O-02 and conditional-access integration suites passed **17/17** using unique synthetic identities in the isolated test database. Coverage included suspension, reactivation, terminal revocation, session revocation, socket disconnect, owner self-lockout prevention, and concurrent policy updates.
- The optional LiveKit container used for the check was stopped afterward. No demo database or object-storage contents were modified.

## Gate 3 — Performance diagnosis (R-083)

The existing 40-message/concurrency-8 workload ran twice against `motionexai_test_o12_20261207_a1b2c3d4`:

| Run | Service send acknowledgement p50 / p95 | Throughput | Elapsed |
| --- | ---: | ---: | ---: |
| 1 | 213 / 2,740 ms | 9.2 messages/s | 4.343 s |
| 2 | 197 / 2,349 ms | 10.3 messages/s | 3.882 s |

These are service-level acknowledgements through authorization, conversation sequencing, message/outbox persistence, and notification-intent writes. They exclude HTTP/socket transport and recipient delivery. `currentActor` serializes tenant authorization under an advisory transaction lock; message sends also serialize sequence allocation on the conversation row. The high tail repeated, but there is no safe evidence to remove those security locks. Notification fan-out/recipient delivery overhead and a separate authorization-only timing were not measured. No performance optimization was made, and these results are not a controlled O-10R comparison.

## Gate 4 — Optional refinements

- **R-065:** Delayed scheduler processing now cancels a scheduled announcement when its acknowledgement deadline has elapsed and records `acknowledgement_deadline_elapsed`. The isolated O-12 announcement acceptance passed.
- **R-067:** Added a task policy regression confirming a transferred department manager gains task management and the former manager loses it. No notification schema or producer was changed.

## Verification and delivery

- PowerShell parser check: passed.
- API TypeScript build: passed.
- O-02 and conditional-access PostgreSQL integration: **17 passed**.
- O-09A PostgreSQL and LiveKit integration: **15 passed**.
- O-12 announcement/task PostgreSQL acceptance: **2 passed**.
- Announcement/task policy unit tests: **22 passed**.
- R-035 performance sample: **1 passed per run**; the other 9 tests in that file were skipped by the name filter.
- No migrations were edited or applied. No demo fixtures were created. No dependency was added. Temporary LiveKit browser harness files were removed.

Changed source files: `Start-MotionexAI-O13A.ps1`, `apps/api/src/announcements/announcements.service.ts`, `apps/api/src/announcements/__tests__/database.acceptance.ts`, and `apps/api/src/tasks/__tests__/policy.test.ts`.

`O13A_SANITIZED_SOURCE.zip` contains only those files and this report. It excludes environment files, runtime credentials, logs, and compiled output.
