# Local Keycloak client redirects (browser and Windows desktop)

For the local `motionexai-web` OIDC client in the development realm at `http://127.0.0.1:18080/realms/master`, keep both browser and desktop callback entries together.

**Valid redirect URIs**

- `http://localhost:3000/*`
- `http://127.0.0.1:18765/desktop/callback`

**Valid post-logout redirect URIs**

- `http://localhost:3000/*`
- `http://127.0.0.1:18765/desktop/logout`

When updating the local Keycloak client, add the desktop entries without removing the browser entries. The desktop uses the system browser and a loopback callback; it does not embed a Keycloak login page.

These wildcard entries are for the local development client only. Production must use exact, environment-specific origins and callbacks. This document does not change the live Keycloak client configuration.
