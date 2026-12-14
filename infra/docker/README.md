# Local infrastructure

Docker Compose in this directory supplies the pilot's local PostgreSQL, Keycloak, Redis, S3-compatible private object storage, ClamAV, Mailpit, and optional LiveKit services. Read the current `docker-compose.yml` and `.env.example` for the exact service names and ports; implementation images and health checks can change independently of this guide.

For the accepted application startup and safe service checks, follow [../../docs/LOCAL_DEVELOPMENT.md](../../docs/LOCAL_DEVELOPMENT.md). Preserve the existing local `.env`, container data, database records, and object-storage contents. Do not run volume removal, database reset, schema push, or fixture operations against the demonstration environment.

The runtime API and migration identities are separate and restricted. Database fixture tests must use a disposable database and the centralized isolation guard. CoreOnly application startup does not imply LiveKit readiness.
