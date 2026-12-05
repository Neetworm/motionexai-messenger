-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "slug" VARCHAR(200) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "keycloak_sub" VARCHAR(255) NOT NULL,
    "email" VARCHAR(320),
    "display_name" VARCHAR(200) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" VARCHAR(64) NOT NULL DEFAULT 'member',
    "status" VARCHAR(32) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "users_keycloak_sub_key" ON "users"("keycloak_sub");

-- CreateIndex
CREATE INDEX "ix_membership_user_id" ON "memberships"("user_id");

-- CreateIndex
CREATE INDEX "ix_membership_tenant_status" ON "memberships"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_tenant_id_user_id_key" ON "memberships"("tenant_id", "user_id");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- M2: Tenant isolation — Row Level Security + minimal role grants
-- ============================================================================
-- These statements run as the schema-migration-owner (motionexai_migrator),
-- which owns the tables. The runtime application role (motionexai_app) is
-- non-superuser, has NO BYPASSRLS, and does NOT own the tenant-owned table,
-- so Row Level Security governs every tenant-owned row it can touch.
--
-- The tenant context is set per transaction by the application via
-- set_config('app.tenant_id', <uuid>, true) (transaction-scoped SET LOCAL).
-- The policy reads it with current_setting('app.tenant_id', true). When no
-- context is set, current_setting returns NULL, the comparison yields no rows,
-- and access fails closed.
-- ============================================================================

-- Grant the runtime role minimal table privileges.
--   memberships    — tenant-owned, RLS-protected (all DML, filtered by policy)
--   organizations — global (read + insert for tenant registration / resolution)
--   users         — global (read + insert for the identity mirror)
GRANT SELECT, INSERT, UPDATE, DELETE ON "memberships" TO "motionexai_app";
GRANT SELECT, INSERT ON "organizations" TO "motionexai_app";
GRANT SELECT, INSERT ON "users" TO "motionexai_app";

-- Sequences (future identity/serial columns). The current schema is uuid-based
-- and has none, but grant defensively for tables added in later milestones.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "public" TO "motionexai_app";

-- --- Tenant-owned table: enable and force Row Level Security ---
-- ENABLE turns RLS on; FORCE also applies RLS to the table owner so the
-- migration-owner cannot bypass isolation when querying tenant data.
ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "memberships" FORCE ROW LEVEL SECURITY;

-- Isolation policy: a row is visible and modifiable only when its tenant_id
-- matches the transaction-scoped tenant context. Missing context => no rows
-- (fail-closed). Applies to SELECT (USING) and INSERT/UPDATE (WITH CHECK).
--
-- NULLIF(..., '') normalizes both an unset setting (NULL) and an empty-string
-- residue (some connection pools leave the GUC as '' after a transaction-local
-- set_config) to NULL, so the uuid cast never errors and the comparison still
-- yields no rows. The tenant UUID itself never leaks: it is transaction-scoped
-- and never persists as a previous tenant's id.
DROP POLICY IF EXISTS "memberships_tenant_isolation" ON "memberships";
CREATE POLICY "memberships_tenant_isolation" ON "memberships"
  FOR ALL
  USING (
    "tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    "tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
