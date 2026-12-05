-- M3: API authentication sessions (global identity table, no RLS).
--
-- A session is a user's authenticated device/session record. It is a GLOBAL
-- table (not tenant-owned), so it is NOT Row-Level-Security protected: a
-- session exists before and independent of any tenant context (Flow 1). It
-- carries the currently-selected tenant (current_tenant_id) so the tenant
-- guard can re-verify membership on every request from the server-issued
-- session, never from client input.
--
-- These statements run as the schema-migration-owner (motionexai_migrator),
-- which owns the table. The runtime application role (motionexai_app) is
-- granted SELECT/INSERT/UPDATE only (no DELETE — session lifecycle beyond
-- revocation is platform-level). Revocation sets revoked_at, which is
-- authoritative and takes effect immediately (ADR-004).

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "keycloak_sub" VARCHAR(255) NOT NULL,
    "current_tenant_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_session_user_id" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "ix_session_expires_at" ON "sessions"("expires_at");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Grant the runtime role the minimal privileges it needs to create, validate
-- and revoke its own sessions. No DELETE: a session is only invalidated by
-- setting revoked_at, never removed by the runtime role.
GRANT SELECT, INSERT, UPDATE ON "sessions" TO "motionexai_app";

-- Sequences (defensive, for future serial columns).
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "public" TO "motionexai_app";

-- The sessions table is a GLOBAL identity table: it is intentionally NOT
-- ENABLE ROW LEVEL SECURITY. Tenant isolation is enforced on the tenant-owned
-- tables (memberships and beyond); a session record is not tenant data.
