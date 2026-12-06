# MotionexAI Messenger — O-03 targeted correction

**Delivery status:** Implementation candidate for Technical Lead review. **NOT accepted, NOT migration-approved, NOT runtime-verified.** Do not overlay or apply to the active local database until the Technical Lead approves. O-04 has not been started.

## 1. Sources and baseline

- Actual upload `helper_folder.zip`: 18 source files, including `workspace.service.ts` (the filename differs from the onboarding text's `helper_folder(1).zip`). The paths were recovered from `O03_REPORT.md`. All candidate source files were inspected; 3 are retained byte-for-byte.
- Actual upload `MotionexAI_O02_reviewed_integration.zip`: used the accepted `rbac.service.ts`, schema, audit implementation and role tests as the O-02 reference. The already-applied O-02 migration is not included or changed. No O-01 frontend files, API startup script, package manifests, dependencies, environment files or lockfiles are included.
- Original supervisor assignment (`Pasted text.txt`), master scope and the uploaded technical design report were inspected. The latter file is named `MotionexAI_Daily_Pilot_Work_Report.docx`, but its actual title is Technical Design & Implementation Report; it is not evidence of current O-03 completion.
- GitHub read-only baseline `Neetworm/motionexai-messenger@62dfb21`: README, package scripts, Prisma service, tenant guard, session service, workspace integration tests and contract version inspected via connector. Baseline README distinguishes demonstrations from implemented functions. Direct Git clone was unavailable (DNS). The latest local tree is not mounted here. No remote repository changes, commits or pushes were made.
- The Technical Lead's confirmed A–H correction list and supplied pilot boundaries govern this change. The complete 25-module specification remains a roadmap, not a completion claim.

## 2. Corrections and decisions for acceptance

| Area | Implementation |
|---|---|
| A — Identifiers | `RbacService.currentActor` now returns `CurrentActorContext` with actual `Membership.id`, after the existing tenant advisory transaction lock and active organization/membership check. Existing `ActorContext` input is unchanged. All channel actor assignment operations use that verified ID. Join/leave controllers return it. `createdBy` is intentionally global `User.id`, never an assignment ID. |
| B — Relationships | Create all referenced unique indexes before FKs. Composite tenant/parent and tenant/membership FKs on all assignment tables, teams and channels; team-scoped channels additionally enforce matching department via `(tenant_id, department_id, team_id)`. Prisma relation fields and reverse relations mirror the DDL. Team-only API input canonicalizes departmentId to the team's parent. Scope deletion cannot silently turn a scoped channel into an org-wide channel. No old migration changes. |
| C — General | One default via partial unique index on tenant_id and SQL CHECKs reserving General, enforcing its public/active/unscoped shape. WorkspaceService inserts General and its audit event in the same transaction as org and owner membership. General participation is implicit for all active tenant members (no mass membership materialization); cannot rename, archive, leave or change its roster through these APIs. Existing-tenant backfill iterates global organizations, sets transaction-local tenant context, prefers oldest active owner then active member, and uses NULL global creator attribution when neither exists. No invented identity, no RLS disable, no owner bypass assumption. Explicit BEGIN/COMMIT for atomic migration. |
| D — Private | Every resource operation checks visibility before management permission. An owner/admin without explicit channel membership receives 404 on valid hidden IDs, including add/remove, roster listing, join/leave, update and archive. The creator is explicitly assigned on channel creation. Audit events contain opaque target ID, action, actor, tenant and timestamps, but no channel names, descriptions, visibility or target participant IDs. The tenant-wide audit therefore reveals an event occurred, not channel contents or roster; the Technical Lead should confirm this minimum audit envelope. |
| E — Public scope | Shared `channel-access.policy.ts` drives list, get, join, roster and mutation authorization; team scope requires team membership or current manager with exact team manager assignment, never merely department membership. Department-scoped public channels use corresponding department membership/manager assignment. Public scoped creators, including admins, must be eligible for that scope; admins can make an explicit ordinary assignment before creating public scoped channels. Private scope is explicit channel membership, not inherited scope membership. Archived resources are absent from active discovery; authorized historical retrieval remains possible, new participation and future posting denied. `requireChannelAccess(...,'post')` additionally requires explicit channel participation except General; O-04 must call it in the locked tenant transaction, not yet wired to any messages. |
| F — Managers | Current active tenant role and exact manager assignment required; manager appointments/removals only owner/admin, and new appointments only to actual active manager-role memberships. Managers can assign/remove ordinary members in their authorized scopes, create scoped channels, and manage their own eligible participating channels; they cannot delegate manager authority. Owner/admin create departments/teams. Permission matrix represents scoped role eligibility, not authorization. |
| G — Contracts | `GET /v1/departments/:departmentId/assignments` and team equivalent return member/manager membership IDs for authorized administrators/assigned managers. `GET /v1/channels/:channelId/members` returns currently eligible active participant IDs or implicit General roster. `ChannelView`/create response add `isJoined`; createdBy is nullable for system-attributed General. Existing assignment response returns actual target tenant role instead of hardcoded member. Existing `/v1/members` resolves IDs to profiles. |
| H — Tests | Existing 18 O-03 DB cases retained/corrected and 8 added (26 total); 6 O-03 policy cases updated, 4 O-02 policy cases checked. DB cases use real SessionService-issued tokens and WorkspaceService creation, unique fixture IDs and scoped cleanup; include negative composite-FK writes, role changes, administrator self-enrollment denial, scoped access, archived/suspended denial, actual controller responses and forced audit/General rollback. |

### Explicit decisions not present verbatim in the candidate

1. Generic channel names are labels, not globally unique identifiers. Removed the candidate tenant-wide unique name constraint to avoid hidden-channel name collision probing. General remains reserved and exactly-one-default protected. Confirm with Technical Lead if a different privacy-preserving public-name uniqueness rule is desired.
2. General uses implicit active tenant membership and nullable creator for existing organizations without an active member. `createdBy` retains its historical global user semantics; the foreign key references `users`, while all assignment membership relationships use tenant-composite membership IDs. No creator is fabricated. New workspaces have their actual creator attributed. There is no automatic private access for role holders.
3. Private channel membership is explicit and independent of ordinary department/team assignments. A manager must still hold the exact manager assignment to administer a scoped private channel. For public scopes, the manager assignment counts only while the tenant role is manager. Existing private members may read authorized historical metadata after archive; joining/posting is denied for archived channel/scope.
4. No direct runtime DELETE grants on new department/team/channel tables; archival is the supported lifecycle. SQL partial index and CHECK constraints are migration-only features not represented as Prisma indexes, and must not be replaced with `db push`.
5. No change to broader post-pilot architecture or scope. No O-04 routes or messaging implementation.

## 3. Exact ZIP manifest (21 files: 20 source files + this report)

Relative to repository root, not a full repository. Retained candidate files are required for an overlay onto the accepted O-02 baseline. All other existing files in the local repo must remain untouched.

| File | Status |
|---|---|
| `apps/api/prisma/migrations/20261207010000_add_departments_teams_channels/migration.sql` | Corrected candidate / workspace source |
| `apps/api/prisma/schema.prisma` | Corrected candidate / workspace source |
| `apps/api/src/auth/__tests__/o03.integration.test.ts` | Corrected candidate / workspace source |
| `apps/api/src/auth/__tests__/o03.rbac.policy.test.ts` | Corrected candidate / workspace source |
| `apps/api/src/auth/auth.module.ts` | Retained candidate (unchanged) |
| `apps/api/src/auth/channel-access.policy.ts` | New policy helper |
| `apps/api/src/auth/channel.controller.ts` | Corrected candidate / workspace source |
| `apps/api/src/auth/channel.service.ts` | Corrected candidate / workspace source |
| `apps/api/src/auth/department.controller.ts` | Corrected candidate / workspace source |
| `apps/api/src/auth/department.service.ts` | Corrected candidate / workspace source |
| `apps/api/src/auth/rbac.service.ts` | Updated accepted O-02 service |
| `apps/api/src/auth/team.controller.ts` | Corrected candidate / workspace source |
| `apps/api/src/auth/team.service.ts` | Corrected candidate / workspace source |
| `apps/api/src/auth/workspace.service.ts` | Corrected candidate / workspace source |
| `packages/contracts/src/audit.ts` | Retained candidate (unchanged) |
| `packages/contracts/src/channels.ts` | Corrected candidate / workspace source |
| `packages/contracts/src/departments.ts` | Corrected candidate / workspace source |
| `packages/contracts/src/index.ts` | Retained candidate (unchanged) |
| `packages/contracts/src/rbac.ts` | Corrected candidate / workspace source |
| `packages/contracts/src/teams.ts` | Corrected candidate / workspace source |
| `docs/O03_CORRECTION_REPORT.md` | New review/verification report |

## 4. Actual verification performed in authoring environment

| Check | Actual result |
|---|---|
| ZIP candidate/O-02 extraction and baseline comparison | Successful; 18 candidate source files, 25 accepted O-02 archive files; 3 retained candidate files byte-identical. |
| TypeScript transpile syntax/emit diagnostics (global TS 5.8.3, Node 22.16.0, decorators enabled) | 18 TS files, 0 diagnostics, exit 0. This is not semantic checking of the NestJS app or generated Prisma client. |
| Isolated strict TypeScript check of `rbac`, `audit`, `departments`, `teams`, `channels`, using baseline version constants | `tsc --strict --target ES2022 --module commonjs --noEmit *.ts`: exit 0. Not whole contracts workspace build. |
| Actual O-02/O-03 RBAC policy test bodies through Node assertion harness | 10 passed (6 O-03, 4 accepted O-02); harness substitutes describe/it/expect.toBe, no Vitest dependency installed. |
| SQL structural assertions (text inspection, not PostgreSQL execution) | PASS: eight ENABLE+FORCE policies, five unique referenced composite indexes before corresponding FKs, five composite membership FKs, explicit transaction and per-tenant setting; no DISABLE/NO FORCE. |
| Database integration declarations | 26 O-03 tests written; not executed. |
| Prisma validate/generate, full project compilation, lint, pnpm/Vitest, PostgreSQL runtime migration and DB tests | NOT RUN: no complete local tree, installed pnpm/Prisma/Vitest dependencies or PostgreSQL service in the container. No migration was applied. |

Do not carry forward the LMArena report's 91 passed/79 skipped as this delivery's execution results. That report refers to the original candidate, not the corrected code.

## 5. Acceptance gates and local commands

First send this candidate to the Technical Lead for review. The following commands are provided for the **approved** integration, not authorization to apply the migration now. Check that the active local repository is still the accepted O-02 baseline plus known local changes; compare changed files before overlaying. Stop if the actual local schema or `rbac.service.ts` differs materially from the accepted snapshots. Keep a safe local backup (including uncommitted changes); do not create a Git checkpoint against the owner's wishes. Never use production data for tests.

### A. Review-only extraction, no live-tree changes

Run from PowerShell. Set `$zip` to the actual downloaded path if it differs.

```powershell
Set-Location 'E:\0.Enterprise_Comunication_SaaS\motionexai-messenger'
$zip = Join-Path $HOME 'Downloads\MotionexAI_O03_corrected_review_candidate.zip'
$review = Join-Path $env:TEMP ('MotionexAI-O03-review-' + [guid]::NewGuid())
Expand-Archive -LiteralPath $zip -DestinationPath $review
Get-ChildItem $review -Recurse -File | ForEach-Object { $_.FullName.Substring($review.Length + 1) }
git status --short
```

### B. Only after Technical Lead approves the source overlay

```powershell
$root = (Get-Location).Path
Get-ChildItem $review -Recurse -File | ForEach-Object {
    $relative = $_.FullName.Substring($review.Length + 1)
    $dest = Join-Path $root $relative
    New-Item -ItemType Directory -Path (Split-Path $dest -Parent) -Force | Out-Null
    Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
}
# Existing locked dependencies; no upgrade.
pnpm --version
node --version
pnpm --filter '@motionexai/api' exec prisma validate --schema prisma/schema.prisma
if ($LASTEXITCODE -ne 0) { throw 'Prisma validation failed; stop' }
pnpm -r --filter './packages/*' build
if ($LASTEXITCODE -ne 0) { throw 'Shared package build failed; stop' }
pnpm --filter '@motionexai/api' prisma:generate
if ($LASTEXITCODE -ne 0) { throw 'Prisma generation failed; stop' }
pnpm -r typecheck
if ($LASTEXITCODE -ne 0) { throw 'Workspace typecheck failed; stop' }
pnpm --filter '@motionexai/api' build
if ($LASTEXITCODE -ne 0) { throw 'API build failed; stop' }
```

Prisma CLI commands run via the API package's existing script. Its configured env must point to the proper runtime and migration roles. If dependencies are absent use `pnpm install --frozen-lockfile` first; do not change dependency versions. Do not reset the DB, edit any applied migration, use `prisma db push`, or start O-04.

### C. Migration gate (after source approval, compile validation and separate migration approval)

Take a database backup. First test on a disposable PostgreSQL 16 copy of the accepted O-02 database (with the same non-superuser migration owner and runtime role). Ensure that the O-03 migration has never been applied there. Include representative existing orgs with an active owner, active ordinary member only, and no active membership; these must be created **before** applying O-03. Use the verified migration-role connection, not the runtime URL or a superuser. Check the Prisma migration status and verify O-02 is applied and unchanged. The command below uses the configured `directUrl`.

```powershell
pnpm --filter '@motionexai/api' exec prisma migrate status --schema prisma/schema.prisma
# Pending O-03 is expected before deploy; investigate all other failures.
# Run only after confirming the disposable DB target and Technical Lead approval:
pnpm --filter '@motionexai/api' prisma:migrate
if ($LASTEXITCODE -ne 0) { throw 'Migration failed; stop and preserve logs' }
pnpm --filter '@motionexai/api' exec prisma migrate status --schema prisma/schema.prisma
if ($LASTEXITCODE -ne 0) { throw 'Migration status failed; stop' }
```

**Required backfill evidence, not yet executed:** use the migration connection in that scratch database with FORCE RLS still enabled. For each known pre-migration fixture tenant ID, run in a transaction (replace the placeholder with the actual fixture ID):

```sql
BEGIN;
SELECT set_config('app.tenant_id', '<fixture tenant UUID>', true);
SELECT id, tenant_id, name, visibility, status, is_default, department_id, team_id, created_by
FROM channels WHERE tenant_id = current_setting('app.tenant_id')::uuid AND is_default;
COMMIT;
```

Each must return exactly one active, public, unscoped General. Verify creator is the active owner when available, active member otherwise, NULL when neither exists. Re-running `prisma migrate deploy` must leave the count unchanged; it should report no pending migrations, not reapply DDL. Check migration logs and role restriction evidence; run O-03 database tests below. Only then approve migration on the actual local integration database.

### D. Tests (same migrated disposable local DB, runtime/migrator URLs kept separate)

The example assumes the actual environment is in `apps/api/.env` and that root `node_modules` contains Vitest, as in the baseline workspace. Use the actual approved env file if different. Node 20.20.2 supports `--env-file`. Do not print environment secrets; ensure existing shell variables do not override the intended test database.

```powershell
$apiEnv = 'apps/api/.env'
if (-not (Test-Path $apiEnv)) { throw 'Use the actual approved API environment file' }
node --env-file=$apiEnv -e "if (!process.env.DATABASE_URL || !process.env.DATABASE_MIGRATION_URL) process.exit(1)"
if ($LASTEXITCODE -ne 0) { throw 'Database test configuration absent' }
node --env-file=$apiEnv ./node_modules/vitest/vitest.mjs run apps/api/src/auth/__tests__/o03.integration.test.ts apps/api/src/auth/__tests__/o03.rbac.policy.test.ts apps/api/src/auth/__tests__/o02.integration.test.ts apps/api/src/auth/__tests__/rbac.policy.test.ts
if ($LASTEXITCODE -ne 0) { throw 'Targeted regression failed; stop' }
node --env-file=$apiEnv ./node_modules/vitest/vitest.mjs run
if ($LASTEXITCODE -ne 0) { throw 'Full regression failed; stop' }
```

Verify 26 O-03 integration tests actually execute (not skipped), all six O-03 policy cases pass, accepted O-02 integration and policy tests pass, existing workspace/auth/tenant-isolation suites run, and all 11 workspace typechecks pass. Test real HTTP endpoints with independent owner/admin/manager/employee sessions after Technical Lead authorizes local runtime integration, including private admin 404 for every operation, public team scope rejection, and actual directory IDs. Use the existing compiled API dev command; do not revert to tsx. Report exact executed results and any skipped tests, compile errors, migration errors, or policy differences to the Technical Lead.

## 6. Final disposition

Source correction bundle complete for review; acceptance pending. No runtime verification, no deployed migration, no external repo writes and no O-04 work. Any hidden local changes absent from the provided archive must be reconciled before copying. Full pilot implementation is not claimed.
