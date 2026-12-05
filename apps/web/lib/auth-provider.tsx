'use client';

/**
 * Authentication & session provider (pilot).
 *
 * Orchestrates the full client-side auth lifecycle:
 *   1. OIDC authorization-code-with-PKCE against Keycloak (via @motionexai/auth-client).
 *   2. Exchange the OIDC access token for a MotionexAI API session (`GET /v1/auth/session`).
 *   3. Persist the API session token and expose it to the API client.
 *   4. Refresh the OIDC token (and re-exchange) before the API session expires,
 *      when a refresh token is available.
 *   5. Logout: revoke the API session, then clear local tokens and redirect to
 *      Keycloak's end-session URL where supported.
 *
 * Also owns workspace state (listing, creation, switching, active tenant) for
 * the pilot flows. Tokens are never exposed in URLs, logs, or the UI.
 */
import * as React from 'react';
import {
  createOidcClient,
  randomUrlSafeString,
  computeCodeChallenge,
  type OidcClient,
  type TokenSet,
} from '@motionexai/auth-client';
import type {
  AuthenticatedIdentity,
  CreateWorkspaceResponse,
  MeResponse,
  SessionResponse,
  WorkspaceSummary,
} from '@motionexai/contracts';
import { ApiService } from './api';
import { WebTokenStorage, WebSessionStorage } from './token-storage';
import {
  getKeycloakClientId,
  getKeycloakIssuer,
  getOidcRedirectUri,
  getOidcScope,
} from './env';

export type AuthStatus =
  | 'loading'
  | 'unauthenticated'
  | 'authenticated'
  | 'error';

export interface AuthState {
  status: AuthStatus;
  error: string | null;
  identity: AuthenticatedIdentity | null;
  workspaces: readonly WorkspaceSummary[];
  activeWorkspace: WorkspaceSummary | null;
  switchId: string | null;
}

const STORAGE_KEYS = {
  pkceVerifier: 'motionexai.pkce.verifier',
  pkceState: 'motionexai.pkce.state',
} as const;

interface AuthContextValue extends AuthState {
  /** Begin the OIDC PKCE flow: redirect to Keycloak. */
  signIn: () => void;
  /** Handle the OIDC callback (code + state) after Keycloak redirects back. */
  handleCallback: (params: { code: string; state: string }) => Promise<void>;
  /** Create a workspace and select it. */
  createWorkspace: (name: string) => Promise<CreateWorkspaceResponse>;
  /** Switch the active workspace. */
  switchWorkspace: (tenantId: string) => Promise<void>;
  /** Refresh the workspace list (e.g. after switching). */
  refreshWorkspaces: () => Promise<void>;
  /** Revoke the session and clear tokens. */
  signOut: () => Promise<void>;
  /** Dismiss the current error. */
  clearError: () => void;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

// Local-only UI preview. Never enable this in a deployed environment.
const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

const DEMO_WORKSPACE: WorkspaceSummary = {
  tenantId: 'demo-tenant-001',
  name: 'MotionexAI Demo',
  slug: 'motionexai-demo',
  role: 'owner',
  status: 'active',
};

const DEMO_IDENTITY: AuthenticatedIdentity = {
  userId: 'demo-user-001',
  keycloakSub: 'demo-keycloak-sub',
  email: 'demo@motionexai.local',
  displayName: 'Demo User',
};

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within <AuthProvider>');
  }
  return ctx;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<AuthState>(() => ({
    status: DEMO_MODE ? 'authenticated' : 'loading',
    error: null,
    identity: DEMO_MODE ? DEMO_IDENTITY : null,
    workspaces: DEMO_MODE ? [DEMO_WORKSPACE] : [],
    activeWorkspace: DEMO_MODE ? DEMO_WORKSPACE : null,
    switchId: null,
  }));

  // Stable singletons (created once).
  const oidcRef = React.useRef<OidcClient | null>(null);
  const apiRef = React.useRef<ApiService | null>(null);
  const sessionStorageRef = React.useRef<WebSessionStorage>(new WebSessionStorage());
  const refreshTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // Reuse the same promise if the same OIDC callback is triggered more than once.
  // Authorization codes are single-use, so duplicate exchanges must be prevented.
  const callbackPromiseRef = React.useRef<{
    key: string;
    promise: Promise<void>;
  } | null>(null);

  // The token the API client sends is the MotionexAI API session token.
  const getApiToken = React.useCallback((): string | null => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem('motionexai.api.session');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { token?: string };
      return parsed.token ?? null;
    } catch {
      return null;
    }
  }, []);

  React.useEffect(() => {
    if (!oidcRef.current) {
      oidcRef.current = createOidcClient(
        {
          issuer: getKeycloakIssuer(),
          clientId: getKeycloakClientId(),
          redirectUri: getOidcRedirectUri(),
          scope: getOidcScope(),
        },
        new WebTokenStorage(),
      );
    }
    if (!apiRef.current) {
      apiRef.current = new ApiService(getApiToken);
    }
  }, [getApiToken]);

  const setError = React.useCallback((error: string | null) => {
    setState((s) => ({ ...s, error }));
  }, []);

  const clearError = React.useCallback(() => {
    setState((s) => ({ ...s, error: null }));
  }, []);

  /** Exchange the OIDC access token for a MotionexAI session and persist it. */
  const exchangeAndStoreSession = React.useCallback(
    async (oidcTokens: TokenSet): Promise<SessionResponse> => {
      const api = apiRef.current;
      if (!api) throw new Error('API client not ready');
      const session = await api.getSession(oidcTokens.accessToken);
      await sessionStorageRef.current.save({
        token: session.token,
        expiresAt: session.expiresAt,
      });
      return session;
    },
    [],
  );

  // Keep a ref to the latest performRefresh so the timer callback always
  // calls the current implementation without creating a dependency cycle.
  const performRefreshRef = React.useRef<() => Promise<void>>(() => Promise.resolve());

  /** Schedule a proactive refresh before the API session expires. */
  const scheduleRefresh = React.useCallback(
    (expiresAt: number) => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
      }
      // Refresh 60s before expiry to avoid racing the deadline.
      const leadMs = 60_000;
      const delay = Math.max(10_000, expiresAt - Date.now() - leadMs);
      refreshTimerRef.current = setTimeout(() => {
        void performRefreshRef.current().catch(() => {
          // On refresh failure, the next API call will surface a 401 and the
          // app will redirect to login. Do not crash the timer.
        });
      }, delay);
    },
    [],
  );

  /** Renew the OIDC token (if a refresh token exists) and re-exchange. */
  const performRefresh = React.useCallback(async () => {
    const oidc = oidcRef.current;
    if (!oidc) return;
    const tokens = await oidc.getTokens();
    if (!tokens?.refreshToken) return; // no refresh support configured
    const renewed = await oidc.refreshTokens(tokens.refreshToken);
    const session = await exchangeAndStoreSession(renewed);
    scheduleRefresh(session.expiresAt);
  }, [exchangeAndStoreSession, scheduleRefresh]);

  // Wire the latest implementation into the ref after creation.
  performRefreshRef.current = performRefresh;

  // Restore an existing session on mount (client-side only).
  React.useEffect(() => {
    // Demo preview must not attempt to restore or validate a real backend session.
    if (DEMO_MODE) return;

    let cancelled = false;
    const bootstrap = async () => {
      const oidc = oidcRef.current;
      if (!oidc) return;
      const storedSession = await sessionStorageRef.current.load();
      const tokens = await oidc.getTokens();

      // No stored API session or no OIDC tokens → unauthenticated.
      if (!storedSession || !tokens) {
        if (!cancelled) setState((s) => ({ ...s, status: 'unauthenticated' }));
        return;
      }

      // The API session may have expired while the tab was closed. Proactively
      // refresh the OIDC token and re-exchange if possible; otherwise validate
      // by fetching /v1/me (which returns 401 on an invalid session).
      try {
        let sessionToken = storedSession.token;
        if (storedSession.expiresAt <= Date.now() && tokens.refreshToken) {
          const renewed = await oidc.refreshTokens(tokens.refreshToken);
          const session = await exchangeAndStoreSession(renewed);
          sessionToken = session.token;
          scheduleRefresh(session.expiresAt);
        }

        const api = apiRef.current;
        if (!api) return;
        // Temporarily use the restored token to fetch identity + workspaces.
        const me = await api.getMe().catch(() => null);
        if (cancelled) return;

        if (!me) {
          // Session invalid and no refresh path → clear and go to login.
          await sessionStorageRef.current.clear();
          setState((s) => ({ ...s, status: 'unauthenticated' }));
          return;
        }

        setState((s) => ({ ...s, status: 'authenticated', identity: me.identity }));
        // Load workspaces; pick the active one from the session's tenant claim.
        try {
          const workspaces = await api.listWorkspaces();
          const active =
            workspaces.find((w) => w.tenantId === me.tenantId) ?? workspaces[0] ?? null;
          if (!cancelled) {
            setState((s) => ({
              ...s,
              status: 'authenticated',
              identity: me.identity,
              workspaces,
              activeWorkspace: active,
            }));
          }
          if (active) scheduleRefresh(storedSession.expiresAt);
        } catch {
          if (!cancelled) setState((s) => ({ ...s, status: 'authenticated' }));
        }
        void sessionToken;
      } catch (err) {
        if (cancelled) return;
        setState((s) => ({
          ...s,
          status: 'unauthenticated',
          error: err instanceof Error ? err.message : 'Session restore failed',
        }));
      }
    };
    void bootstrap();
    return () => {
      cancelled = true;
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signIn = React.useCallback(() => {
    const oidc = oidcRef.current;
    if (!oidc || typeof window === 'undefined') return;
    const verifier = randomUrlSafeString(32);
    const state = randomUrlSafeString(16);
    window.sessionStorage.setItem(STORAGE_KEYS.pkceVerifier, verifier);
    window.sessionStorage.setItem(STORAGE_KEYS.pkceState, state);
    // Compute the S256 challenge and redirect to Keycloak.
    void computeCodeChallenge(verifier).then((challenge) => {
      window.location.assign(oidc.buildAuthorizationUrl(state, challenge));
    });
  }, []);

  const handleCallback = React.useCallback(
    ({ code, state }: { code: string; state: string }): Promise<void> => {
      if (DEMO_MODE) {
        return Promise.reject(new Error('Authentication callbacks are disabled in local demo mode.'));
      }

      const callbackKey = `${state}:${code}`;
      const existing = callbackPromiseRef.current;

      // If this exact callback is already running or has completed, reuse it.
      // This prevents a second request from redeeming the same single-use code.
      if (existing?.key === callbackKey) {
        return existing.promise;
      }

      const promise = (async () => {
        const oidc = oidcRef.current;
        if (!oidc) throw new Error('OIDC client not ready');

        const expectedState =
          typeof window !== 'undefined'
            ? window.sessionStorage.getItem(STORAGE_KEYS.pkceState)
            : null;
        const verifier =
          typeof window !== 'undefined'
            ? window.sessionStorage.getItem(STORAGE_KEYS.pkceVerifier)
            : null;

        if (!expectedState || state !== expectedState) {
          throw new Error(
            'Invalid or missing OAuth state — possible CSRF. Please sign in again.',
          );
        }

        if (!verifier) {
          throw new Error('Missing PKCE verifier — please sign in again.');
        }

        try {
          const tokens = await oidc.exchangeCode(code, verifier);
          const session = await exchangeAndStoreSession(tokens);

          if (typeof window !== 'undefined') {
            window.sessionStorage.removeItem(STORAGE_KEYS.pkceVerifier);
            window.sessionStorage.removeItem(STORAGE_KEYS.pkceState);
          }

          setState((s) => ({
            ...s,
            status: 'authenticated',
            identity: session.identity,
          }));
          scheduleRefresh(session.expiresAt);

        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Sign-in failed';
          setError(message);
          throw err;
        }
      })();

      // Store immediately so any subsequent invocation receives this promise.
      callbackPromiseRef.current = {
        key: callbackKey,
        promise,
      };

      return promise;
    },
    [exchangeAndStoreSession, scheduleRefresh, setError],
  );

  const refreshWorkspaces = React.useCallback(async () => {
    if (DEMO_MODE) return;
    const api = apiRef.current;
    if (!api) return;
    const workspaces = await api.listWorkspaces();
    setState((s) => {
      const active =
        s.activeWorkspace && workspaces.some((w) => w.tenantId === s.activeWorkspace!.tenantId)
          ? s.activeWorkspace
          : workspaces[0] ?? null;
      return { ...s, workspaces, activeWorkspace: active };
    });
  }, []);

  const createWorkspace = React.useCallback(
    async (name: string): Promise<CreateWorkspaceResponse> => {
      if (DEMO_MODE) {
        throw new Error('Workspace creation is unavailable in local demo mode.');
      }
      const api = apiRef.current;
      if (!api) throw new Error('API client not ready');
      const created = await api.createWorkspace({ name });
      // Refresh the list and select the newly created workspace.
      const workspaces = await api.listWorkspaces();
      const createdSummary: WorkspaceSummary = {
        tenantId: created.organization.tenantId,
        name: created.organization.name,
        slug: created.organization.slug,
        role: created.membership.role,
        status: created.membership.status,
      };
      setState((s) => ({
        ...s,
        workspaces,
        activeWorkspace:
          workspaces.find((w) => w.tenantId === created.organization.tenantId) ??
          createdSummary,
      }));
      return created;
    },
    [],
  );

  const switchWorkspace = React.useCallback(async (tenantId: string) => {
    if (DEMO_MODE) {
      if (tenantId === 'demo-tenant-001') {
        setState((s) => ({ ...s, activeWorkspace: DEMO_WORKSPACE, switchId: null }));
      }
      return;
    }
    const api = apiRef.current;
    if (!api) throw new Error('API client not ready');
    setState((s) => ({ ...s, switchId: tenantId }));
    try {
      const switched = await api.switchTenant({ tenantId });
      // The API re-issued the session token; persist the new one.
      await sessionStorageRef.current.save({
        token: switched.token,
        expiresAt: switched.expiresAt,
      });
      scheduleRefresh(switched.expiresAt);
      // Refresh identity + workspaces for the new tenant context.
      const me = await api.getMe();
      const workspaces = await api.listWorkspaces();
      setState((s) => ({
        ...s,
        identity: me.identity,
        workspaces,
        activeWorkspace:
          workspaces.find((w) => w.tenantId === tenantId) ?? s.activeWorkspace,
        switchId: null,
      }));
    } catch (err) {
      setState((s) => ({ ...s, switchId: null }));
      throw err;
    }
  }, [scheduleRefresh]);

  const signOut = React.useCallback(async () => {
    if (DEMO_MODE) {
      setState({
        status: 'unauthenticated',
        error: null,
        identity: null,
        workspaces: [],
        activeWorkspace: null,
        switchId: null,
      });
      return;
    }

    const api = apiRef.current;
    const oidc = oidcRef.current;
    try {
      if (api) await api.logout();
    } catch {
      // Logout is best-effort; clear local state regardless.
    }
    if (oidc) await oidc.clearTokens();
    await sessionStorageRef.current.clear();
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
    setState({
      status: 'unauthenticated',
      error: null,
      identity: null,
      workspaces: [],
      activeWorkspace: null,
      switchId: null,
    });
    // End the Keycloak SSO session where supported, then return to the app.
    if (oidc && typeof window !== 'undefined') {
      window.location.assign(
        oidc.buildEndSessionUrl(
          `${window.location.origin}${window.location.pathname}`,
        ),
      );
    }
  }, []);

  const value: AuthContextValue = React.useMemo(
    () => ({
      ...state,
      signIn,
      handleCallback,
      createWorkspace,
      switchWorkspace,
      refreshWorkspaces,
      signOut,
      clearError,
    }),
    [
      state,
      signIn,
      handleCallback,
      createWorkspace,
      switchWorkspace,
      refreshWorkspaces,
      signOut,
      clearError,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Convenience hook to read the current identity (for headers etc.). */
export function useIdentity(): AuthenticatedIdentity | null {
  return useAuth().identity;
}

/** Convenience hook to read the current MeResponse-style context. */
export function useMeContext(): MeResponse | null {
  const { identity, activeWorkspace } = useAuth();
  if (!identity || !activeWorkspace) return null;
  return { identity, tenantId: activeWorkspace.tenantId };
}
