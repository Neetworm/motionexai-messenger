# MotionexAI Messenger — Local Development Infrastructure

Docker Compose-based local environment for the supporting services. The
application code (`apps/web`, `apps/api`, `apps/desktop`, `apps/worker`) runs
on the host via `pnpm` and connects to these services over `localhost`. This
file contains **no application containers** — only infrastructure.

## Architecture

```
                    +---------------------+
   host (pnpm) --->|  127.0.0.1 ports    |
   apps/api   ---->|   + Docker network  |
   apps/worker -->|   | motionexai-net   |
                   +--+-----+-----+-----+-----+-----+
                      |     |     |     |     |     |
                 postgres keycloak redis minio clamav mailpit
                  (2 DBs)  (OIDC)  (cache) (S3) (scan) (email)
                              + livekit (optional profile)
```

All services attach to one internal bridge network (`motionexai-net`) and
publish ports bound to `127.0.0.1` only, so nothing is exposed beyond the host.

## Service responsibilities

| Service | Image | Responsibility |
|---|---|---|
| `postgres` | `postgres:16-alpine` | Application database **and** Keycloak database (two separate DBs + two non-superuser users) |
| `keycloak` | `quay.io/keycloak/keycloak:26.0.0` | OIDC identity provider |
| `redis` | `redis:7-alpine` | Cache, Socket.IO adapter, presence, job infrastructure |
| `minio` | `minio/minio` | S3-compatible object storage (local dev) |
| `clamav` | `clamav/clamav:1.0.4` | Malware scanning for file uploads |
| `mailpit` | `axllent/mailpit:1.18` | Local transactional email capture |
| `livekit` | `livekit/server:dev` | Optional self-hosted WebRTC media server (profile-gated) |

## PostgreSQL tenancy of databases and credentials

One PostgreSQL container hosts two databases with **separate, non-superuser**
credentials. The container admin (`postgres`) is used only for first-time
initialization and is **never** used by the application or Keycloak.

| Database | User | Used by | Superuser? |
|---|---|---|---|
| `motionexai` | `motionexai_app` | Application (API, worker) | No |
| `keycloak` | `keycloak_app` | Keycloak | No |

Databases and users are created by `postgres/init.sh`, which runs **once** on
first-time volume initialization.

## Local ports and access URLs

| Service | Port(s) | URL / access |
|---|---|---|
| PostgreSQL | 5432 | `localhost:5432` (app DB `motionexai`, Keycloak DB `keycloak`) |
| Keycloak | 18080 | Admin UI: <http://localhost:18080> (sign in with the bootstrap admin) |
| Redis | 6379 | `localhost:6379` |
| MinIO | 9000 (API), 9001 (console) | Console: <http://localhost:9001> |
| ClamAV | 3310 | clamd (scan service) |
| Mailpit | 1025 (SMTP), 8025 (UI) | UI: <http://localhost:8025>; SMTP `localhost:1025` |
| LiveKit | 7880 | `ws://localhost:7880` (optional) |

> Ports are configurable via `infra/docker/.env`.

## Prerequisites

- **Docker Desktop** for Windows (with the Compose plugin).
- No other prerequisites for these services.

## Setup (first time)

From the `infra/docker` directory:

```powershell
cd infra\docker
Copy-Item .env.example .env
docker compose up -d
```

Then wait for services to become healthy:

```powershell
docker compose ps
```

All services should show `healthy`. `keycloak` starts only after `postgres` is
healthy (declared dependency). ClamAV's first start downloads virus
definitions and can take several minutes before it is fully ready.

## Start the core infrastructure

```powershell
cd infra\docker
docker compose up -d
docker compose ps          # wait for "healthy"
```

## Start with the optional LiveKit media server

```powershell
cd infra\docker
docker compose --profile livekit up -d
docker compose ps          # includes the livekit service
```

## Stop the infrastructure

```powershell
cd infra\docker
docker compose down
```

This stops and removes the containers. **Persistent volumes are kept** (see
below), so restarting later restores your data.

## Data reset (WARNING)

This **deletes all local persistent data** — databases, object storage, Redis
data, ClamAV definitions and LiveKit data. It cannot be undone.

```powershell
cd infra\docker
docker compose down -v
```

The `-v` flag removes the named volumes. After this, the next `docker compose
up -d` re-initializes PostgreSQL from `postgres/init.sh` (fresh databases and
users) and re-downloads ClamAV definitions.

## Persistent volumes

Named volumes persist data across restarts (`docker compose down` keeps them):

| Volume | Holds |
|---|---|
| `pg_data` | PostgreSQL data (both databases) |
| `keycloak_data` | Keycloak runtime data |
| `redis_data` | Redis append-only data |
| `minio_data` | Object storage |
| `clamav_data` | ClamAV virus definitions |
| `livekit_data` | LiveKit data (optional) |

## Environment variables

All variables are documented in `infra/docker/.env.example`. Copy it to `.env`
and adjust as needed. Application-side connection values are documented in the
root `.env.example`.

## Known limitations and unverified items

- **LiveKit** runs the `dev` image tag. Pin a specific release tag for
  reproducibility before any real use. Cross-network media may require a TURN
  server, which is not configured here (localhost-only testing).
- **ClamAV** first start downloads virus definitions; the healthcheck reflects
  binary liveness, not full definition readiness.
- **Health checks are configured but were not executed** in the authoring
  environment (Docker was unavailable there). Confirm with `docker compose ps`
  on your machine.
- No application authentication, tenant provisioning, migrations, messaging,
  meetings or business logic is implemented here — these services are
  infrastructure only.
