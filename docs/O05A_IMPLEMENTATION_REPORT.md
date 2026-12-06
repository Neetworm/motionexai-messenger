# O-05A — Secure file sharing — review candidate

Source: `MotionexAI_Integrated_Baseline(1).zip`. Verified 228/228 listed SHA256 entries; the manifest itself is the only unlisted file. The supplied source contains the R-024 tenant-binding check, actual F-01/F-02/F-03 interfaces and O-04 messaging. AGENTS.md has an older roadmap paragraph; actual source takes precedence. Existing migrations are untouched. No external/local-owner repository, database, live servers, or environment files were changed. A private scratch Git baseline was used solely for diff generation.

## Functionality and decisions

- New `FilesModule` imports existing `AuthModule` and uses global `PrismaService`, `TenantGuard`, `RbacService.currentActor` and the existing authorization lock. REST paths: GET `/v1/files/limits`, GET `/v1/files`, POST `/v1/files/query`, POST `/v1/files` (one multipart field `file`), GET `/v1/files/:id/download`, DELETE `/v1/files/:id`.
- New metadata `file_assets`: tenant and uploader composite relationship, immutable UUID object location, original safe display name, MIME, size, SHA-256, quarantine/ready/rejected/failed/deleting/deleted status and cleanup state. RLS ENABLE+FORCE; runtime SELECT/INSERT/UPDATE only. A nullable `messages.attachment_id` with composite FK and unique tenant/file constraint binds exactly one uploaded file to one persisted message. An existing message/outbox transaction creates the reference; attachment identity participates in duplicate checks. Existing text-only messages work unchanged. REST and socket sends accept optional `attachmentId`; send ACK, history, sync and authorized realtime event views include safe attachment metadata only.
- Private, unshared uploads visible only to their uploader. A shared file inherits conversation read authority, even for its uploader. Direct conversations require explicit participation; private channels require existing explicit membership, scoped public channels reuse `channelAccessWhere`. Administrators cannot bypass. New posting requires existing O-04 `authorize(post)` and active direct counterpart. After network download, both session and active resource access are checked again; no signed URLs. Previously downloaded copies cannot be revoked. Archived authorized history remains readable, matching current O-03/O-04 policy. Align `readableConversationWhere` with any stricter read policy Codex introduces during O-08.
- 10 MiB hard cap and configurable smaller `FILE_MAX_BYTES`. Pilot allowlist PDF, PNG, JPEG, UTF-8 TXT with extension/signature checks (not a full PDF/image parser). Reject unsafe names, unsupported types and empty bodies. Always force browser download as application/octet-stream with nosniff; no active inline rendering. Malware scanning uses clamd INSTREAM and only explicit `stream: OK` releases a file. Malware, timeout, scanner error and storage error fail closed. Storage bytes are verified by SHA-256 and size before download. The scanner must have a current signature DB and limits configured to detect/exclude scan-limit and encrypted/unscannable content; acceptance requires EICAR and scan-limit testing. The design does not claim an antivirus can detect all malware.
- Object key `tenants/{tenant UUID}/files/{file UUID}` generated exclusively on server. One private non-versioned S3-compatible bucket; use dedicated least-privilege credentials, no anonymous/public policy, no browser credentials. The SDK is the official pinned `@aws-sdk/client-s3` 3.750.0 (new dependency); no dependency upgrade elsewhere. Package registry was unreachable here, so the lockfile must be regenerated and reviewed after dependency resolution. Existing Silo/MinIO infrastructure used; no alternative object store. ClamAV uses Node TCP, no additional scanner dependency.
- Metadata is committed before object write. Object stored privately, scanned, then released in a fresh locked transaction after session revalidation. Failed/deleting records retain recovery metadata. A 60s maintenance sweep retries object removal and transitions stale quarantines after one hour; failed PUTs receive a second deletion after a grace period. This is a bounded pilot recovery mechanism, not a complete object-store reconciliation system. On abnormal crash/network partition beyond grace, inspect the private bucket for residual keys and reconcile by metadata before production. Explicit deletion is restricted to the uploader's unshared ready or fully cleaned failed/rejected files; shared messages retain attachments. Runtime role cannot hard-delete metadata. No tenant purge implemented. Upload metadata and byte storage are bounded per request; add deployment-level request concurrency/rate limits before exposure.
- Arctic Blue Files screen replaces only the Files preview route. Upload/scan status is truthful; listing is server-filtered by filename and private/shared scope with stable `(createdAt,id)` cursor (new file timestamps use millisecond precision). Download is authenticated, never an object URL from S3. Composer can select a clean private upload or upload a new one; one file per message; no-caption send explicitly uses `Shared a file`. Pending state preserves attachment ID and retry UUID; errors remain visible. Preview navigation badge for Files is removed. Same verified auth session queue, no persistent browser storage, no authentication changes.

## Overlap and integration (Technical Lead approval first)

This bundle is **new files plus minimal unified diff**, not a replacement checkout. In particular `messaging.service.ts`, `realtime.gateway.ts`, `messaging-workspace.tsx`, `store.ts`, `app-shell.tsx`, schema, package manifests and shared clients may have changed in Codex's O-08 work. Merge only the intended hunks. Never replace newer files. Do not apply this migration to any active/demo database until reviewed, isolated migration succeeds and Technical Lead approves it separately.

PowerShell from repo root, with ZIP path adjusted if necessary:

```powershell
Set-Location 'E:\0.Enterprise_Comunication_SaaS\motionexai-messenger'
$zip = Join-Path $HOME 'Downloads\MotionexAI_O05A_Secure_Files.zip'
$stage = Join-Path $env:TEMP ('motionexai-o05a-' + [guid]::NewGuid())
Expand-Archive -LiteralPath $zip -DestinationPath $stage
# Inspect every existing-file hunk before changing the repository.
Get-Content (Join-Path $stage 'docs/O05A_overlap.patch')
git apply --check (Join-Path $stage 'docs/O05A_overlap.patch')
# If nonzero: STOP, manually reconcile the patch against Codex's newer source.
if ($LASTEXITCODE -ne 0) { throw 'Overlap patch conflicts; merge manually before continuing' }
$files = Get-ChildItem $stage -Recurse -File | Where-Object { $_.Extension -ne '.patch' }
foreach ($f in $files) {
  $rel = $f.FullName.Substring($stage.Length + 1)
  if ((Test-Path -LiteralPath $rel) -and ((Get-FileHash -LiteralPath $rel).Hash -ne (Get-FileHash -LiteralPath $f.FullName).Hash)) { throw "New file collision: $rel" }
}
# Only after review and collision checks:
git apply (Join-Path $stage 'docs/O05A_overlap.patch')
if ($LASTEXITCODE -ne 0) { throw 'Patch failed; stop' }
foreach ($f in $files) {
  $rel = $f.FullName.Substring($stage.Length + 1)
  if (!(Test-Path -LiteralPath $rel)) { New-Item -ItemType Directory -Force -Path (Split-Path $rel -Parent) | Out-Null; Copy-Item -LiteralPath $f.FullName -Destination $rel }
}
pnpm install --no-frozen-lockfile
pnpm --filter '@motionexai/api' exec prisma validate --schema prisma/schema.prisma
pnpm --filter '@motionexai/api' prisma:generate
pnpm -r --filter './packages/*' build
pnpm --filter '@motionexai/api' typecheck
pnpm --filter '@motionexai/api' build
pnpm --filter '@motionexai/web' typecheck
pnpm exec vitest run apps/api/src/files/__tests__/file-validation.test.ts apps/web/lib/__tests__/o05a-files.test.ts apps/web/lib/messaging/__tests__/f02.test.ts
```
Stop on any failed command. Do not build Next.js production output in a running development server's directory. Review lockfile resolution and dependency security before acceptance. The patch does not contain a generated lockfile because npm registry DNS was unavailable. `pnpm install --no-frozen-lockfile` is necessary after approving the dependency.

## Local storage/scanner and isolated database setup

Configure the existing private Silo/MinIO bucket and ClamAV, not a public bucket. Add only the following keys to the API's own local environment using existing credentials/configuration management (do not commit .env):

- `FILE_S3_ENDPOINT` (local S3 API, usually http://127.0.0.1:9000), `FILE_S3_REGION` (default us-east-1), `FILE_S3_BUCKET`, `FILE_S3_ACCESS_KEY`, `FILE_S3_SECRET_KEY` (dedicated server-only service identity restricted to the chosen private bucket's object GET/PUT/DELETE). Provision a private non-versioned bucket; do not create or use public URLs.
- `FILE_MAX_BYTES` optional 1..10485760 (default 10485760), `CLAMAV_HOST` default 127.0.0.1, `CLAMAV_PORT` default 3310. Verify clamd accepts INSTREAM, has loaded fresh signatures, StreamMaxLength/MaxFileSize at least upload limit, and fail-closed scanning policy for exceeded scan limits (`AlertExceedsMax yes`) and encrypted/unscannable containers where supported. Do not declare scanner ready merely because its TCP port opens. The supplied Compose configuration does not prove these settings; verify using the actual running image/config before pilot acceptance. No Compose changes made.

Create a unique **disposable** database named `motionexai_o05_test_<suffix>` with the same migration/runtime roles and existing initialization/grants, and a separate private bucket `motionexai-o05-test-<suffix>`. Verify database and role identity before any mutations. Do not use motionexai_demo_o04 or the original database. Once migration has been reviewed, set process-scoped `DATABASE_URL` to the isolated runtime connection and `DATABASE_MIGRATION_URL` to the isolated migration connection (values from your local secure configuration, never echo). Run:

```powershell
pnpm --filter '@motionexai/api' prisma:migrate
pnpm --filter '@motionexai/api' exec prisma migrate status --schema prisma/schema.prisma
# Set these only to the disposable database already verified above:
$env:O05_TEST_DATABASE_URL = $env:DATABASE_URL
$env:O05_TEST_MIGRATION_URL = $env:DATABASE_MIGRATION_URL
$env:O05_RUN_INTEGRATION = '1'
# Set FILE_S3_* to the dedicated private test bucket, and CLAMAV_* to actual scanner.
pnpm exec vitest run apps/api/src/files/__tests__/o05a.integration.test.ts
Remove-Item Env:O05_RUN_INTEGRATION
```

The integration suite refuses non-O05 test database names, role mismatch, bypass/superuser runtime roles and non-test bucket names before writing fixtures. It uses actual Prisma, object store and ClamAV clients. Cleanup is scoped to generated fixture organizations/IDs and storage keys; never sweep unrelated data. It tests service-level authorization with isolated actor fixtures, not actual browser/Keycloak login. HTTP multipart, CORS and two independently authenticated accounts must be verified in the local web application. Run existing O-01/O-02/O-03 and O-04 regression suites on an isolated database (not live). Restore the original process environment safely afterwards; do not edit actual env files for testing.

## Actual verification

O-05A has since been integrated into the current O-08R repository and verified with installed workspace dependencies and local infrastructure. The detailed combined record is in [O10_INTEGRATION_REPORT.md](O10_INTEGRATION_REPORT.md).

- Prisma schema validation and client generation passed with Prisma 6.19.3. Contract build, API/web typechecks and API compilation passed.
- Focused Vitest passed: five files / 35 tests, covering file validation, bounded upload concurrency, attachment client behavior, F-02 and shell navigation.
- Actual isolated PostgreSQL 16, Silo storage and ClamAV 1.5.5 acceptance: 6/6 tests passed, including concurrent uploads/429 limit, attachment persistence/idempotency, channel revocation, cross-tenant denial, forced RLS, scanner unavailable and EICAR handling.
- Isolated target `motionexai_test_o10_381db8fd`, private bucket `motionexai-o10-test-381db8fd`; seven migrations were applied at Gate 1 (eight following O-05B). Post-test read-only verification found no O-05A fixtures.
- ClamAV limits/fail-closed settings were read back from the running service. The file recovery sweep enumerates IDs from the explicitly global `organizations` grant; every file query/update stays in a tenant-scoped transaction under forced RLS.

## Remaining acceptance gates

1. Real authenticated browser upload/download and attachment-sharing acceptance, including file access after a workspace/session change, remains pending.
2. Production rate limits, retention/reconciliation, storage backup and tenant purge require a separate production-hardening review; local pilot verification is not production acceptance.

O-05A is locally integrated and isolated-infrastructure verified. Independent browser acceptance remains pending. Search and other features are tracked in the O-10 integration report.

## Exact file inventory

New implementation paths (copy these only when absent or byte-identical):
- `apps/api/prisma/migrations/20261209010000_add_secure_files/migration.sql`
- `apps/api/src/files/__tests__/file-validation.test.ts`
- `apps/api/src/files/__tests__/o05a.integration.test.ts`
- `apps/api/src/files/clamav.ts`
- `apps/api/src/files/file-access.ts`
- `apps/api/src/files/file-validation.ts`
- `apps/api/src/files/files.controller.ts`
- `apps/api/src/files/files.module.ts`
- `apps/api/src/files/files.service.ts`
- `apps/api/src/files/object-storage.ts`
- `apps/web/components/files/file-actions.tsx`
- `apps/web/components/files/files-workspace.tsx`
- `apps/web/components/files/use-files-api.ts`
- `apps/web/lib/__tests__/o05a-files.test.ts`
- `apps/web/lib/files-api.ts`
- `packages/contracts/src/files.ts`

Existing paths modified by the overlap patch (review/merge against current Codex tree):
- `apps/api/package.json`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/app.module.ts`
- `apps/api/src/messaging/messaging.controller.ts`
- `apps/api/src/messaging/messaging.service.ts`
- `apps/api/src/messaging/realtime.gateway.ts`
- `apps/web/components/messaging/messaging-workspace.tsx`
- `apps/web/components/previews/index.tsx`
- `apps/web/components/shell/app-shell.tsx`
- `apps/web/lib/messaging/model.ts`
- `apps/web/lib/messaging/store.ts`
- `packages/api-client/src/client.ts`
- `packages/contracts/src/index.ts`
- `packages/contracts/src/messaging.ts`
- `packages/realtime-client/src/client.ts`

Bundle support files: `docs/O05A_IMPLEMENTATION_REPORT.md`, `docs/O05A_overlap.patch`. Modified existing files are delivered as patch hunks rather than replacement copies.

New implementation files: 16. Modified existing paths: 15.
