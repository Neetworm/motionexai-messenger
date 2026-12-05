<div align="center">

# MotionexAI Messenger

### A workspace-first communication experience

**Arctic Blue · Light UI · Next.js · React · TypeScript**

[Overview](#overview) · [Pilot capabilities](#pilot-capabilities) · [Architecture](#technical-foundation) · [Run locally](#run-locally) · [Roadmap](#next-steps)

</div>

---

> **Project status:** Frontend pilot / scaffold. The repository contains an implemented authentication and workspace foundation plus a frontend demonstration layer for core navigation and collaboration surfaces. Some demo interactions are browser-local and are not backed by messaging, realtime, meeting or notification services.

## Overview

MotionexAI Messenger is an organization-oriented communication workspace designed around a clean, familiar messaging experience. The pilot focuses on establishing the application shell, visual language, identity/workspace entry points, and the navigation paths that make the product usable as one coherent application.

The interface uses the **Arctic Blue** light theme: white surfaces, pale blue-gray backgrounds, indigo/electric-blue accents, restrained borders, rounded cards, and Inter typography.

## Pilot capabilities

### Foundation

- Next.js App Router frontend using React and TypeScript.
- Shared UI primitives in `@motionexai/ui` (including buttons, cards, inputs, avatars, badges, skeletons, labels and spinner).
- Arctic Blue light-only design tokens and responsive layout foundation.
- Keycloak OIDC Authorization Code + PKCE authentication flow in the live-auth path.
- API session exchange, token refresh support and logout integration in the authentication foundation.
- Workspace onboarding foundation: list/create/select/switch flows using the defined M3/M4 API contracts.

### Frontend workspace experience

- Workspace shell with left navigation, top navigation and content area.
- Home dashboard with entry points to messages, directory, meetings, notifications, desktop information and settings.
- Channel navigation and conversation view.
- Local demo message composition and conversation history for demonstration.
- Directory/presence preview.
- In-app notification list with local read/unread and dismiss interactions.
- Settings surface for local demo preferences.
- Desktop capability information surface with browser notification test where supported.
- Back and Home navigation affordances, responsive navigation and profile/sign-out entry points where connected in the active shell.

**Demo-only behavior:** local messages, notification state, demo channels/preferences and sample directory data may be stored in browser state/local storage. They do not imply server persistence, multi-user delivery or production authorization.

## Screenshots

Replace the placeholders below with current screenshots from the running application.

| Home dashboard | Conversation |
|---|---|
| `<!-- TODO: add screenshots/home.png -->` | `<!-- TODO: add screenshots/conversation.png -->` |

| Notifications | Settings |
|---|---|
| `<!-- TODO: add screenshots/notifications.png -->` | `<!-- TODO: add screenshots/settings.png -->` |

| Desktop information | Directory / Meetings |
|---|---|
| `<!-- TODO: add screenshots/desktop.png -->` | `<!-- TODO: add screenshots/directory-meetings.png -->` |

## Technical foundation

- **Frontend:** Next.js 14, React 18, TypeScript, Tailwind CSS.
- **UI:** shared `@motionexai/ui` package and Lucide icons.
- **Identity:** Keycloak / OpenID Connect (Authorization Code + PKCE).
- **API contract:** NestJS REST API under `/v1`.
- **Data platform direction:** PostgreSQL, Prisma and tenant-scoped access controls.
- **Realtime direction:** Socket.IO client/server boundary.
- **Meetings direction:** LiveKit integration boundary.
- **Desktop direction:** Electron shell.

The repository architecture is intended to remain a modular monolith at the backend boundary, with explicit module ownership and contracts.

## Run locally

From the repository root:

```powershell
pnpm install
pnpm --filter @motionexai/web dev
```

Open `http://localhost:3000`.

For the temporary browser demo bypass, add this to `apps/web/.env.local`:

```dotenv
NEXT_PUBLIC_DEMO_MODE=true
```

Restart the web dev server after changing environment variables.

> Keep demo mode local. Do not deploy a frontend auth bypass to a public environment. Remove the flag to return to the normal authentication router.

## Verification

Run the checks supported by the repository scripts:

```powershell
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

If a command fails, record the exact failing package/test and do not describe the overall repository as passing. Database-backed tests may require a configured test database.

## Current pilot boundary

The pilot is **not** claiming production-ready messaging or collaboration infrastructure. The following are not part of the current demonstrable implementation unless separately integrated and verified:

- Server-persisted messages and multi-user message delivery.
- Socket.IO realtime presence, typing, read receipts and cross-client synchronization.
- Production channel/DM membership management and permission enforcement.
- File upload, object storage, malware scanning, download authorization and retention.
- LiveKit-backed audio/video meetings, meeting recording and meeting chat.
- Push delivery through service workers/Web Push and OS-level notification delivery.
- Native Electron system tray, deep links and desktop capture-source picker.
- Organization administration, billing, audit/reporting, compliance retention and mobile clients.

These remain future integration work, not implied features of the browser demo.

## Next steps

1. Stabilize navigation and interaction behavior: every visible control must navigate, perform an action, or show an explicit unavailable-state explanation.
2. Connect channel and conversation views to the approved API contracts.
3. Implement message persistence, pagination and authorization.
4. Add Socket.IO delivery and presence after the message API is stable.
5. Connect directory and membership data to tenant-scoped endpoints.
6. Integrate LiveKit meeting lifecycle and participant tokens.
7. Add notification persistence and delivery channels.
8. Complete Electron-native capabilities and end-to-end testing.

## Repository conventions

- Keep secrets out of Git; use `.env.example` for documented variable names only.
- Keep local `.env`, credentials, tokens, build output and dependency folders out of commits.
- Preserve the Arctic Blue light theme unless a deliberate design decision changes it.
- Treat UI-only demo state as temporary scaffolding, not a backend contract.
