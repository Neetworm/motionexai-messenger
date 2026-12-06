-- O-02: RBAC, organization member administration, secure invitations,
-- and persistent security audit events.
--
-- This migration runs as the schema-migration-owner (motionexai_migrator),
-- which owns all tables. The runtime application role (motionexai_app) is
-- non-superuser, has NO BYPASSRLS, and does NOT own the new tenant-owned
-- tables, so Row Level Security governs every row it can touch.
--
-- New tenant-owned tables: invitations, audit_events.
-- Global table change: users gains email_verified (backward-compatible).

-- ============================================================================
-- Add email_verified to users (global table, backward-compatible)
-- ============================================================================
ALTER TABLE "users" ADD COLUMN "email_verified" BOOLEAN NOT NULL DEFAULT false;

-- ============================================================================
-- CreateTable: invitations (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "role" VARCHAR(64) NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'pending',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "inviter_user_id" UUID NOT NULL,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateTable: audit_events (tenant-owned, RLS-protected)
-- ============================================================================
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "target_id" VARCHAR(64) NOT NULL,
    "metadata" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- ============================================================================
-- CreateIndex
-- ============================================================================
CREATE UNIQUE INDEX "uq_invitation_token_hash" ON "invitations"("token_hash");
CREATE UNIQUE INDEX "uq_invitation_tenant_token" ON "invitations"("tenant_id", "token_hash");
CREATE INDEX "ix_invitation_tenant_status" ON "invitations"("tenant_id", "status");
CREATE INDEX "ix_invitation_tenant_email" ON "invitations"("tenant_id", "email");
CREATE INDEX "ix_audit_tenant_action" ON "audit_events"("tenant_id", "action");
CREATE INDEX "ix_audit_tenant_created" ON "audit_events"("tenant_id", "created_at");

-- ============================================================================
-- AddForeignKey
-- ============================================================================
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_inviter_user_id_fkey"
  FOREIGN KEY ("inviter_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_fkey"
  FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Grant minimal table privileges to the runtime role
-- ============================================================================
GRANT SELECT, INSERT, UPDATE ON "invitations" TO "motionexai_app";
GRANT SELECT, INSERT ON "audit_events" TO "motionexai_app";
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_events" FROM "motionexai_app";
REVOKE DELETE, TRUNCATE ON "invitations" FROM "motionexai_app";
GRANT UPDATE ("email", "email_verified", "updated_at") ON "users" TO "motionexai_app";

-- ============================================================================
-- Enable and force Row Level Security on new tenant-owned tables
-- ============================================================================
ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invitations" FORCE ROW LEVEL SECURITY;
ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_events" FORCE ROW LEVEL SECURITY;

-- ============================================================================
-- RLS policies for invitations
-- ============================================================================
-- Tenant-isolation policy: a row is visible and modifiable only when its
-- tenant_id matches the transaction-scoped tenant context. Missing context
-- => no rows (fail-closed). Applies to ALL operations (SELECT + DML).
DROP POLICY IF EXISTS "invitations_tenant_isolation" ON "invitations";
CREATE POLICY "invitations_tenant_isolation" ON "invitations"
  FOR ALL
  USING (
    "tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    "tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- ============================================================================
-- RLS policies for audit_events
-- ============================================================================
-- Audit events are append-only for the runtime role (INSERT only). The
-- tenant-isolation policy restricts reads to the active tenant context.
DROP POLICY IF EXISTS "audit_events_tenant_isolation" ON "audit_events";
CREATE POLICY "audit_events_tenant_isolation" ON "audit_events"
  FOR ALL
  USING (
    "tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    "tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );

-- Pre-membership lookup: only a single pending, unexpired invitation matching
-- the hash of the supplied secret AND the verified identity email is visible.
-- SELECT only; writes still require the ordinary tenant context policy.
CREATE POLICY "invitations_accept_lookup" ON "invitations"
  FOR SELECT TO "motionexai_app"
  USING (
    NULLIF(current_setting('app.tenant_id', true), '') IS NULL
    AND "token_hash" = NULLIF(current_setting('app.invitation_hash', true), '')
    AND "email" = NULLIF(current_setting('app.invitation_email', true), '')
    AND "status" = 'pending' AND "expires_at" > statement_timestamp()
  );
ALTER TABLE "invitations" ADD CONSTRAINT "invitation_role_check" CHECK ("role" IN ('admin','manager','member'));
ALTER TABLE "invitations" ADD CONSTRAINT "invitation_status_check" CHECK ("status" IN ('pending','accepted','revoked','expired'));
