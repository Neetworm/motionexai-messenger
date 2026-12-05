#!/bin/bash
# MotionexAI Messenger — PostgreSQL initialization.
#
# Runs once, on first-time initialization of the pg_data volume (the official
# PostgreSQL entrypoint sources .sh files from /docker-entrypoint-initdb.d).
# Creates:
#   - Application database "motionexai"  + roles:
#       * motionexai_app      — runtime-application (non-superuser, no BYPASSRLS,
#                                 USAGE on schema only; does NOT own tenant tables)
#       * motionexai_migrator — schema-migration-owner (non-superuser, owns the
#                                 schema and tables; runs Prisma migrations only)
#   - Keycloak database   "keycloak"    + non-superuser user "keycloak_app"
#
# The container admin (POSTGRES_USER, a superuser) is used only to run this
# script. The application connects as the runtime role, Keycloak as keycloak_app,
# and migrations as the migration-owner — never as the admin.
#
# Row Level Security: tenant-owned tables are ENABLE+FORCE secured in the Prisma
# migration. The runtime role has no BYPASSRLS and does not own those tables, so
# it cannot read or modify rows outside the active tenant context.
#
# SQL safety: values are passed to psql as variables (-v) and referenced with
# psql's safe substitution operators:
#   :'name'  -> single-quoted string, with escaping applied (no SQL injection)
#   :"name"  -> double-quoted identifier
# The heredoc delimiter is quoted (<<'SQL') so bash does NOT expand anything;
# only psql resolves the :'name' / :"name" operators.
set -euo pipefail

echo ">> Initializing MotionexAI local databases and users..."

# Shared variable arguments for every psql call below.
VAR_ARGS=(
  -v APP_DB_NAME="$APP_DB_NAME"
  -v APP_DB_USER="$APP_DB_USER"
  -v APP_DB_PASSWORD="$APP_DB_PASSWORD"
  -v MIGRATOR_DB_USER="$MIGRATOR_DB_USER"
  -v MIGRATOR_DB_PASSWORD="$MIGRATOR_DB_PASSWORD"
  -v KEYCLOAK_DB_NAME="$KEYCLOAK_DB_NAME"
  -v KEYCLOAK_DB_USER="$KEYCLOAK_DB_USER"
  -v KEYCLOAK_DB_PASSWORD="$KEYCLOAK_DB_PASSWORD"
)

# --- Application database + runtime role + schema-migration-owner role ---
# The runtime role (APP_DB_USER) is non-superuser, has NO BYPASSRLS, and gets
# only CONNECT on the database + USAGE on the schema. It does NOT own the
# schema or any tenant table, so Row Level Security (set in the Prisma
# migration) governs every tenant-owned row it can touch.
#
# The migration-owner role (MIGRATOR_DB_USER) is non-superuser but owns the
# schema (CREATE + USAGE). Prisma migrations run as this role and create/own
# the tables; it is never used for request-time queries.
psql -v ON_ERROR_STOP=1 "${VAR_ARGS[@]}" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE DATABASE :"APP_DB_NAME";
CREATE USER :"APP_DB_USER" WITH PASSWORD :'APP_DB_PASSWORD' NOSUPERUSER NOBYPASSRLS;
-- CREATEDB lets `prisma migrate dev` create its shadow database. The migration
-- owner is still non-superuser and has no BYPASSRLS.
CREATE USER :"MIGRATOR_DB_USER" WITH PASSWORD :'MIGRATOR_DB_PASSWORD' NOSUPERUSER NOBYPASSRLS CREATEDB;
GRANT CONNECT ON DATABASE :"APP_DB_NAME" TO :"APP_DB_USER";
GRANT CONNECT ON DATABASE :"APP_DB_NAME" TO :"MIGRATOR_DB_USER";
SQL

psql -v ON_ERROR_STOP=1 "${VAR_ARGS[@]}" \
  --username "$POSTGRES_USER" --dbname "$APP_DB_NAME" <<'SQL'
-- Transfer ownership of the public schema to the migration role so that the
-- schema-migration-owner owns the schema and every table/index/constraint the
-- Prisma migration creates. Runs as the PostgreSQL initialization administrator
-- (POSTGRES_USER, a superuser) after connecting to the application database.
-- The runtime role keeps USAGE only and never gains ownership.
ALTER SCHEMA public OWNER TO :"MIGRATOR_DB_USER";
GRANT USAGE ON SCHEMA public TO :"APP_DB_USER";
GRANT ALL ON SCHEMA public TO :"MIGRATOR_DB_USER";
SQL

# --- Keycloak database + non-superuser user ---
psql -v ON_ERROR_STOP=1 "${VAR_ARGS[@]}" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE DATABASE :"KEYCLOAK_DB_NAME";
CREATE USER :"KEYCLOAK_DB_USER" WITH PASSWORD :'KEYCLOAK_DB_PASSWORD';
GRANT ALL PRIVILEGES ON DATABASE :"KEYCLOAK_DB_NAME" TO :"KEYCLOAK_DB_USER";
SQL

psql -v ON_ERROR_STOP=1 -v KEYCLOAK_DB_USER="$KEYCLOAK_DB_USER" \
  --username "$POSTGRES_USER" --dbname "$KEYCLOAK_DB_NAME" <<'SQL'
GRANT ALL ON SCHEMA public TO :"KEYCLOAK_DB_USER";
SQL

echo ">> Databases and users created:"
echo "   - ${APP_DB_NAME}  (runtime user: ${APP_DB_USER}, migration user: ${MIGRATOR_DB_USER})"
echo "   - ${KEYCLOAK_DB_NAME}  (user: ${KEYCLOAK_DB_USER})"
echo ">> MotionexAI PostgreSQL initialization complete."
