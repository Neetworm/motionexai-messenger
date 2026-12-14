BEGIN;

-- O-03: Departments, Teams, and Channels.
--
-- This migration runs as the schema-migration-owner (motionexai_migrator),
-- which owns all tables. The runtime application role (motionexai_app) is
-- non-superuser, has NO BYPASSRLS, and does NOT own the new tenant-owned
-- tables, so Row Level Security governs every row it can touch.
--
-- New tenant-owned tables: departments, department_members, department_managers,
-- teams, team_members, team_managers, channels, channel_members.
--
-- All new tenant-owned tables carry a non-null tenant_id, have ENABLE + FORCE
-- RLS with tenant-scoped policies, and prevent cross-tenant relations through
-- composite foreign keys.

-- ============================================================================
-- CreateTable: departments (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" VARCHAR(500),
    "status" VARCHAR(32) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateTable: department_members (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "department_members" (
    "id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "department_members_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateTable: department_managers (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "department_managers" (
    "id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "department_managers_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateTable: teams (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "teams" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" VARCHAR(500),
    "status" VARCHAR(32) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateTable: team_members (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "team_members" (
    "id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_members_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateTable: team_managers (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "team_managers" (
    "id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_managers_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateTable: channels (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "channels" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" VARCHAR(500),
    "visibility" VARCHAR(16) NOT NULL DEFAULT 'public',
    "department_id" UUID,
    "team_id" UUID,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(32) NOT NULL DEFAULT 'active',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "channels_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateTable: channel_members (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "channel_members" (
    "id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "channel_members_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateIndex
-- ============================================================================
CREATE UNIQUE INDEX "uq_department_tenant_name" ON "departments"("tenant_id", "name");
CREATE INDEX "ix_department_tenant_status" ON "departments"("tenant_id", "status");

CREATE UNIQUE INDEX "uq_dept_mgr_dept_membership" ON "department_managers"("department_id", "membership_id");
CREATE INDEX "ix_dept_mgr_tenant_membership" ON "department_managers"("tenant_id", "membership_id");

CREATE UNIQUE INDEX "uq_dept_mem_dept_membership" ON "department_members"("department_id", "membership_id");
CREATE INDEX "ix_dept_mem_tenant_membership" ON "department_members"("tenant_id", "membership_id");

CREATE UNIQUE INDEX "uq_team_tenant_dept_name" ON "teams"("tenant_id", "department_id", "name");
CREATE INDEX "ix_team_tenant_status" ON "teams"("tenant_id", "status");

CREATE UNIQUE INDEX "uq_team_mgr_team_membership" ON "team_managers"("team_id", "membership_id");
CREATE INDEX "ix_team_mgr_tenant_membership" ON "team_managers"("tenant_id", "membership_id");

CREATE UNIQUE INDEX "uq_team_mem_team_membership" ON "team_members"("team_id", "membership_id");
CREATE INDEX "ix_team_mem_tenant_membership" ON "team_members"("tenant_id", "membership_id");

CREATE UNIQUE INDEX "uq_channel_default_per_tenant" ON "channels"("tenant_id") WHERE "is_default";
CREATE INDEX "ix_channel_tenant_status" ON "channels"("tenant_id", "status");
CREATE INDEX "ix_channel_tenant_visibility" ON "channels"("tenant_id", "visibility");

CREATE UNIQUE INDEX "uq_channel_mem_channel_membership" ON "channel_members"("channel_id", "membership_id");
CREATE INDEX "ix_channel_mem_tenant_membership" ON "channel_members"("tenant_id", "membership_id");

-- ============================================================================
CREATE UNIQUE INDEX "uq_membership_tenant_id" ON "memberships"("tenant_id", "id");
CREATE UNIQUE INDEX "uq_department_tenant_id" ON "departments"("tenant_id", "id");
CREATE UNIQUE INDEX "uq_team_tenant_id" ON "teams"("tenant_id", "id");
CREATE UNIQUE INDEX "uq_channel_tenant_id" ON "channels"("tenant_id", "id");
CREATE UNIQUE INDEX "uq_team_tenant_department_id" ON "teams"("tenant_id", "department_id", "id");

-- AddForeignKey — all tenant-scoped, preventing cross-tenant relations
-- ============================================================================
-- Departments
ALTER TABLE "departments" ADD CONSTRAINT "departments_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Department managers
ALTER TABLE "department_managers" ADD CONSTRAINT "department_managers_department_id_fkey"
  FOREIGN KEY ("tenant_id", "department_id") REFERENCES "departments"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "department_managers" ADD CONSTRAINT "department_managers_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Department members
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_department_id_fkey"
  FOREIGN KEY ("tenant_id", "department_id") REFERENCES "departments"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Teams
ALTER TABLE "teams" ADD CONSTRAINT "teams_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "teams" ADD CONSTRAINT "teams_department_id_fkey"
  FOREIGN KEY ("tenant_id", "department_id") REFERENCES "departments"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Team managers
ALTER TABLE "team_managers" ADD CONSTRAINT "team_managers_team_id_fkey"
  FOREIGN KEY ("tenant_id", "team_id") REFERENCES "teams"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "team_managers" ADD CONSTRAINT "team_managers_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Team members
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_fkey"
  FOREIGN KEY ("tenant_id", "team_id") REFERENCES "teams"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Channels
ALTER TABLE "channels" ADD CONSTRAINT "channels_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "channels" ADD CONSTRAINT "channels_department_id_fkey"
  FOREIGN KEY ("tenant_id", "department_id") REFERENCES "departments"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "channels" ADD CONSTRAINT "channels_team_id_fkey"
  FOREIGN KEY ("tenant_id", "department_id", "team_id") REFERENCES "teams"("tenant_id", "department_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "channels" ADD CONSTRAINT "channels_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Channel members
ALTER TABLE "channel_members" ADD CONSTRAINT "channel_members_channel_id_fkey"
  FOREIGN KEY ("tenant_id", "channel_id") REFERENCES "channels"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "channel_members" ADD CONSTRAINT "channel_members_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Composite FK to enforce that department_members/managers reference
-- memberships within the SAME tenant. This is the database-enforced
-- cross-tenant relation prevention.
ALTER TABLE "department_members" ADD CONSTRAINT "department_members_membership_fkey"
  FOREIGN KEY ("tenant_id", "membership_id")
  REFERENCES "memberships"("tenant_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "department_managers" ADD CONSTRAINT "department_managers_membership_fkey"
  FOREIGN KEY ("tenant_id", "membership_id")
  REFERENCES "memberships"("tenant_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "team_members" ADD CONSTRAINT "team_members_membership_fkey"
  FOREIGN KEY ("tenant_id", "membership_id")
  REFERENCES "memberships"("tenant_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "team_managers" ADD CONSTRAINT "team_managers_membership_fkey"
  FOREIGN KEY ("tenant_id", "membership_id")
  REFERENCES "memberships"("tenant_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "channel_members" ADD CONSTRAINT "channel_members_membership_fkey"
  FOREIGN KEY ("tenant_id", "membership_id")
  REFERENCES "memberships"("tenant_id", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;



-- ============================================================================
-- Grant minimal table privileges to the runtime role
-- ============================================================================
GRANT SELECT, INSERT, UPDATE ON "departments" TO "motionexai_app";
GRANT SELECT, INSERT, DELETE ON "department_members" TO "motionexai_app";
GRANT SELECT, INSERT, DELETE ON "department_managers" TO "motionexai_app";
GRANT SELECT, INSERT, UPDATE ON "teams" TO "motionexai_app";
GRANT SELECT, INSERT, DELETE ON "team_members" TO "motionexai_app";
GRANT SELECT, INSERT, DELETE ON "team_managers" TO "motionexai_app";
GRANT SELECT, INSERT, UPDATE ON "channels" TO "motionexai_app";
GRANT SELECT, INSERT, DELETE ON "channel_members" TO "motionexai_app";

-- ============================================================================
-- Enable and force Row Level Security on all new tenant-owned tables
-- ============================================================================
ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "departments" FORCE ROW LEVEL SECURITY;
ALTER TABLE "department_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "department_members" FORCE ROW LEVEL SECURITY;
ALTER TABLE "department_managers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "department_managers" FORCE ROW LEVEL SECURITY;
ALTER TABLE "teams" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "teams" FORCE ROW LEVEL SECURITY;
ALTER TABLE "team_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team_members" FORCE ROW LEVEL SECURITY;
ALTER TABLE "team_managers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team_managers" FORCE ROW LEVEL SECURITY;
ALTER TABLE "channels" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "channels" FORCE ROW LEVEL SECURITY;
ALTER TABLE "channel_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "channel_members" FORCE ROW LEVEL SECURITY;

-- ============================================================================
-- RLS policies for all new tenant-owned tables
-- ============================================================================
-- Each table gets a tenant-isolation policy: a row is visible and modifiable
-- only when its tenant_id matches the transaction-scoped tenant context.
-- Missing context => no rows (fail-closed).

DROP POLICY IF EXISTS "departments_tenant_isolation" ON "departments";
CREATE POLICY "departments_tenant_isolation" ON "departments"
  FOR ALL
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS "department_members_tenant_isolation" ON "department_members";
CREATE POLICY "department_members_tenant_isolation" ON "department_members"
  FOR ALL
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS "department_managers_tenant_isolation" ON "department_managers";
CREATE POLICY "department_managers_tenant_isolation" ON "department_managers"
  FOR ALL
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS "teams_tenant_isolation" ON "teams";
CREATE POLICY "teams_tenant_isolation" ON "teams"
  FOR ALL
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS "team_members_tenant_isolation" ON "team_members";
CREATE POLICY "team_members_tenant_isolation" ON "team_members"
  FOR ALL
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS "team_managers_tenant_isolation" ON "team_managers";
CREATE POLICY "team_managers_tenant_isolation" ON "team_managers"
  FOR ALL
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS "channels_tenant_isolation" ON "channels";
CREATE POLICY "channels_tenant_isolation" ON "channels"
  FOR ALL
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS "channel_members_tenant_isolation" ON "channel_members";
CREATE POLICY "channel_members_tenant_isolation" ON "channel_members"
  FOR ALL
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- ============================================================================
-- CHECK constraints
-- ============================================================================
ALTER TABLE "departments" ADD CONSTRAINT "department_status_check" CHECK ("status" IN ('active', 'archived'));
ALTER TABLE "teams" ADD CONSTRAINT "team_status_check" CHECK ("status" IN ('active', 'archived'));
ALTER TABLE "channels" ADD CONSTRAINT "channel_visibility_check" CHECK ("visibility" IN ('public', 'private'));
ALTER TABLE "channels" ADD CONSTRAINT "channel_status_check" CHECK ("status" IN ('active', 'archived'));

-- ============================================================================
-- Default General invariants and tenant-context backfill.
-- The organizations table is global. FORCE RLS remains in effect throughout.
ALTER TABLE "channels" ADD CONSTRAINT "channel_team_scope_check" CHECK (team_id IS NULL OR department_id IS NOT NULL);
ALTER TABLE "channels" ADD CONSTRAINT "channel_general_check" CHECK (
  (is_default AND name = 'General' AND visibility = 'public' AND status = 'active' AND department_id IS NULL AND team_id IS NULL)
  OR (NOT is_default AND lower(btrim(name)) <> 'general' AND created_by IS NOT NULL)
);
DO $$
DECLARE org record; creator uuid;
BEGIN
  FOR org IN SELECT id FROM "organizations" ORDER BY id LOOP
    PERFORM set_config('app.tenant_id', org.id::text, true);
    SELECT m.user_id INTO creator FROM "memberships" m
      WHERE m.tenant_id = org.id AND m.status = 'active'
      ORDER BY (m.role = 'owner') DESC, m.created_at, m.id LIMIT 1;
    -- An organization without any active member gets system-provisioned General
    -- with NULL attribution; no identity or membership is fabricated.
    INSERT INTO "channels" (id, tenant_id, name, description, visibility, is_default, status, created_by, created_at, updated_at)
    VALUES (gen_random_uuid(), org.id, 'General', 'Default organization-wide channel', 'public', true, 'active', creator, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT (tenant_id) WHERE is_default DO NOTHING;
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
END $$;
COMMIT;
