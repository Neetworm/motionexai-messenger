# Local development and pilot operations

## Environment safety

Use Node.js 20.20.2, pnpm 9.15.4, and the repository's locked dependencies. Preserve protected local runtime and storage configuration. Do not copy the root `.env` into `apps/api`; it can contain a migration URL for a different target. The API launcher loads the verified runtime configuration. `apps/web/.env.local` contains only required public OIDC/API URLs and must match the Keycloak issuer, client ID, and local redirect configuration.

Next.js embeds `NEXT_PUBLIC_*` values during compilation. After a frontend environment change, rebuild the frontend with the correct local file before launching it. Do not replace `.next` while the web process is serving it. Stop and restart only the web process for an approved frontend build; keep the API running unless the API itself needs a restart.

## Start the accepted local pilot

1. Confirm Docker Desktop and the required existing containers are healthy. Start only stopped existing services with the documented Compose service names; do not recreate containers or remove volumes.
2. Confirm the protected runtime configuration remains present and the web environment file is complete. The O-14 launcher performs read-only checks for frontend configuration, build freshness, actual database identity, restricted runtime/migrator roles, and all 14 completed migrations.
3. If the frontend needs rebuilding, ensure it is not serving the current build, then run:

   ```powershell
   pnpm --filter @motionexai/web build
   ```

4. From the repository root, launch the approved API and web processes:

   ```powershell
   .\Start-MotionexAI-O14.ps1 -Mode CoreOnly -Migration14DatabasePromotionApproved
   ```

   `CoreOnly` deliberately makes no LiveKit readiness claim. Use `-Mode FullStack` only when meetings/media are required and the existing local LiveKit service must be healthy.

5. Verify `http://localhost:3001/health` and `http://localhost:3000` return HTTP 200. Verify an unauthenticated messaging endpoint returns HTTP 401. Complete sign-in and workspace/data checks in the browser.

The migration approval switch is a required startup guard for the known migration-14 pilot target; the launcher itself does not apply migrations. Never use startup as a migration command. The O-13A launcher remains the API/web process implementation used by O-14.

## First-time local infrastructure

Inspect the compose file and configured local environment before use:

```powershell
docker compose -f infra/docker/docker-compose.yml config
docker compose -f infra/docker/docker-compose.yml ps
```

Only for an explicitly prepared development environment, start missing services by name using the Compose file and existing environment file. Do not run volume deletion, database reset, schema push, or fixture-writing commands against the demonstration target. Database tests require a disposable isolated database and the centralized identity guard.

## Local endpoints

| Service | Local address |
| --- | --- |
| Web | `http://localhost:3000` |
| API | `http://localhost:3001` |
| Keycloak | `http://127.0.0.1:18080` |
| OIDC issuer | `http://127.0.0.1:18080/realms/master` |

For local browser and desktop redirect URIs, see [Local Keycloak client callbacks](LOCAL_KEYCLOAK_CLIENT_CONFIGURATION.md). For reverse-proxy conditional access, see [Trusted proxy requirements](CONDITIONAL_ACCESS_PROXY.md); forward only client addresses from explicitly trusted proxy peers.
