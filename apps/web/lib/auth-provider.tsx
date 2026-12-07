'use client';

import * as React from 'react';
import { createOidcClient, randomUrlSafeString, computeCodeChallenge, type OidcClient, type TokenSet } from '@motionexai/auth-client';
import type { AuthenticatedIdentity, CreateWorkspaceResponse, MeResponse, SessionResponse, WorkspaceSummary } from '@motionexai/contracts';
import { ApiService, ApiClientError } from './api';
import { getDesktopBridge, DESKTOP_REDIRECT, DESKTOP_NONCE, validateDesktopTokens } from './desktop-bridge';
import { WebTokenStorage, WebSessionStorage } from './token-storage';
import { executeSessionRequest } from './workspace-session';
import type { SessionExpectation, SessionRequestRunner } from './workspace-api';
import { getKeycloakClientId, getKeycloakIssuer, getOidcRedirectUri, getOidcScope } from './env';

export type AuthStatus = 'loading' | 'unauthenticated' | 'authenticated' | 'error';
export interface AuthState {
  status: AuthStatus;
  error: string | null;
  identity: AuthenticatedIdentity | null;
  workspaces: readonly WorkspaceSummary[];
  activeWorkspace: WorkspaceSummary | null;
  switchId: string | null;
}
interface AuthContextValue extends AuthState {
  signIn: () => void;
  handleCallback: (params: { code: string; state: string }) => Promise<void>;
  createWorkspace: (name: string) => Promise<CreateWorkspaceResponse>;
  switchWorkspace: (tenantId: string) => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  openWorkspacePicker: () => void;
  signOut: () => Promise<void>;
  clearError: () => void;
  runSessionRequest: SessionRequestRunner;
}
const STORAGE_KEYS = { pkceVerifier: 'motionexai.pkce.verifier', pkceState: 'motionexai.pkce.state' } as const;
const emptyState: AuthState = { status: 'unauthenticated', error: null, identity: null, workspaces: [], activeWorkspace: null, switchId: null };
const AuthContext = React.createContext<AuthContextValue | null>(null);
const messageOf = (err: unknown, fallback: string) => err instanceof Error ? err.message : fallback;

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within <AuthProvider>');
  return ctx;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<AuthState>({ ...emptyState, status: 'loading' });
  const clients = React.useRef<{ oidc: OidcClient; api: ApiService } | null>(null);
  const storage = React.useRef(new WebSessionStorage());
  const queue = React.useRef<Promise<unknown>>(Promise.resolve());
  const callback = React.useRef<{ key: string; promise: Promise<void> } | null>(null);
  const bootstrap = React.useRef<Promise<void> | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshRef = React.useRef<() => Promise<void>>(() => Promise.resolve());
  const signingOut = React.useRef(false);
  const pickerOpen = React.useRef(false);
  const mounted = React.useRef(false);
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const uncertainToken = React.useRef<string | null>(null);

  // Lazy initialization also works when the callback child's effect runs before
  // the provider's mount effect. Nothing accesses browser storage during SSR.
  const getClients = React.useCallback(() => {
    if (!clients.current) {
      const desktop = getDesktopBridge();
      const issuer = getKeycloakIssuer(), clientId = getKeycloakClientId();
      clients.current = {
        oidc: createOidcClient({ issuer, clientId, redirectUri: desktop ? DESKTOP_REDIRECT : getOidcRedirectUri(), scope: getOidcScope(), ...(desktop ? { validateInitialTokens: (tokens: TokenSet) => validateDesktopTokens(tokens, issuer, clientId) } : {}) }, new WebTokenStorage()),
        api: new ApiService(async () => (await storage.current.load())?.token ?? null),
      };
    }
    return clients.current;
  }, []);
  const serial = React.useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(fn, fn);
    queue.current = run.then(() => undefined, () => undefined);
    return run;
  }, []);
  const clearTimer = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const clearError = React.useCallback(() => setState(s => ({ ...s, error: null })), []);
  const scheduleRefresh = React.useCallback((expiresAt: number) => {
    clearTimer();
    if (!mounted.current || signingOut.current) return;
    // Short-lived Keycloak tokens must not trigger a refresh every second.
    const remaining = Math.max(0, expiresAt - Date.now());
    const lead = Math.min(60_000, Math.floor(remaining * 0.2));
    timer.current = setTimeout(() => { void refreshRef.current(); }, Math.max(1000, remaining - lead));
  }, [clearTimer]);

  const switchAndVerify = React.useCallback(async (tenantId: string): Promise<MeResponse> => {
    const { api } = getClients();
    const prior = await storage.current.load();
    if (prior && prior.token === uncertainToken.current) throw new Error('Previous request outcome is unknown. Sign out and sign in again before switching workspaces.');
    const switched = await api.switchTenant({ tenantId });
    if (switched.tenantId !== tenantId) throw new Error('Workspace switch returned an unexpected tenant.');
    await storage.current.save({ token: switched.token, expiresAt: switched.expiresAt, tenantId });
    const me = await api.getMe();
    if (me.tenantId !== tenantId) throw new Error('Workspace verification failed. Select a workspace again.');
    return me;
  }, [getClients]);

  // Stage the renewed session in an isolated API client. The live client keeps
  // its previous verified session until the candidate has the correct tenant.
  // No unbound session is exposed to an already mounted workspace.
  const establish = React.useCallback(async (tokens: TokenSet, previousTenant: string | null) => {
    const prior = await storage.current.load();
    let candidateToken: string | null = null;
    const api = new ApiService(() => candidateToken);
    try {
      const session = await api.getSession(tokens.accessToken);
      candidateToken = session.token;
      let expiresAt = session.expiresAt;
      let identity = session.identity;
      let workspaces = await api.listWorkspaces();
      let active: WorkspaceSummary | null = null;
      let error: string | null = null;
      if (previousTenant && workspaces.some(w => w.tenantId === previousTenant)) {
        try {
          const switched = await api.switchTenant({ tenantId: previousTenant });
          candidateToken = switched.token;
          if (switched.tenantId !== previousTenant) throw new Error('Unexpected tenant in switch response.');
          const me = await api.getMe();
          if (me.tenantId !== previousTenant || me.identity.userId !== session.identity.userId) {
            throw new Error('Workspace verification failed.');
          }
          expiresAt = switched.expiresAt;
          identity = me.identity;
          active = workspaces.find(w => w.tenantId === me.tenantId) ?? null;
        } catch (err) {
          // Discard a possibly bound candidate and obtain a clean global session.
          try { await api.logout(); } catch { /* best-effort revocation */ }
          candidateToken = null;
          const unbound = await api.getSession(tokens.accessToken);
          candidateToken = unbound.token;
          expiresAt = unbound.expiresAt;
          identity = unbound.identity;
          workspaces = await api.listWorkspaces();
          error = messageOf(err, 'Please choose a workspace again.');
        }
      } else if (previousTenant) {
        error = 'Your previous workspace is no longer available.';
      }
      if (signingOut.current) {
        try { await api.logout(); } catch { /* best-effort revocation */ }
        return;
      }
      await storage.current.save({ token: candidateToken, expiresAt, tenantId: active?.tenantId ?? null });
      // Keep the same keyed shell mounted on a successful same-tenant renewal.
      // A lost membership still removes the shell; an open picker stays open.
      setState({ status: 'authenticated', identity, workspaces,
        activeWorkspace: pickerOpen.current ? null : active, switchId: null, error });
      scheduleRefresh(Math.min(expiresAt, tokens.expiresAt));
      // Retire the superseded application session after the new one is published.
      if (prior && prior.token !== candidateToken) {
        try { await new ApiService(() => prior.token).logout(); } catch { /* old session expires naturally */ }
      }
    } catch (err) {
      if (candidateToken) {
        try { await api.logout(); } catch { /* best-effort revocation */ }
      }
      throw err;
    }
  }, [scheduleRefresh]);

  // A refresh response need not contain a replacement ID token. Keep the
  // original ID token for the standard RP-initiated logout hint.
  const renewOidc = React.useCallback(async (oidc: OidcClient, tokens: TokenSet): Promise<TokenSet> => {
    if (!tokens.refreshToken) throw new Error('Session expired. Please sign in again.');
    const renewed = await oidc.refreshTokens(tokens.refreshToken);
    if (!renewed.idToken && tokens.idToken) {
      const merged = { ...renewed, idToken: tokens.idToken };
      await new WebTokenStorage().save(merged);
      return merged;
    }
    return renewed;
  }, []);

  const failSession = React.useCallback(async (err: unknown) => {
    clearTimer();
    try { await clients.current?.oidc.clearTokens(); } catch { /* clear API session as well */ }
    await storage.current.clear();
    if (!signingOut.current) setState({ ...emptyState, error: messageOf(err, 'Sign-in failed. Please try again.') });
  }, [clearTimer]);

  // The backend binds workspace context to a mutable session record. Hold the
  // same queue as switch/renew/logout until each F-01 request settles.
  const runSessionRequest: SessionRequestRunner = React.useCallback(<T,>(expected: SessionExpectation, task: (token: string, oidc: string | null) => Promise<T>, signal?: AbortSignal): Promise<T> => serial(async () => { try { return await executeSessionRequest(expected, {
    snapshot: () => ({ status: stateRef.current.status, userId: stateRef.current.identity?.userId ?? null,
      tenantId: stateRef.current.activeWorkspace?.tenantId ?? null, pickerOpen: pickerOpen.current, signingOut: signingOut.current }),
    loadSession: () => storage.current.load(),
    loadOidc: () => getClients().oidc.getTokens(),
    onUncertain: token => { uncertainToken.current = token; },
  }, task, signal); }
    catch (err) {
      if (err instanceof ApiClientError && expected.tenantId !== undefined) {
        if (err.code === 'ACCESS_POLICY_DENIED') {
          pickerOpen.current = true;
          if (!signingOut.current) setState(s => ({ ...s, activeWorkspace: null, switchId: null, error: err.message }));
        } else if (err.status === 401) await failSession(err);
      }
      throw err;
    }
  }), [getClients, serial, failSession]);

  const performRefresh = React.useCallback(() => serial(async () => {
    if (signingOut.current) return;
    try {
      const { oidc } = getClients();
      const prior = await storage.current.load();
      if (prior && prior.expiresAt > Date.now()) await new ApiService(() => prior.token).listWorkspaces();
      const tokens = await oidc.getTokens();
      if (!tokens) throw new Error('Session expired. Please sign in again.');
      // Without a refresh token, keep the existing session until its effective
      // expiry instead of repeatedly exchanging the same OIDC access token.
      if (!tokens.refreshToken) {
        const expiry = Math.min(prior?.expiresAt ?? tokens.expiresAt, tokens.expiresAt);
        const remaining = expiry - Date.now();
        if (remaining <= 0) throw new Error('Session expired. Please sign in again.');
        clearTimer();
        if (mounted.current && !signingOut.current) {
          timer.current = setTimeout(() => { void refreshRef.current(); }, remaining + 50);
        }
        return;
      }
      // Keep the existing verified session and shell while a candidate renews.
      const renewed = await renewOidc(oidc, tokens);
      await establish(renewed, prior?.tenantId ?? null);
    } catch (err) { await failSession(err); }
  }), [clearTimer, establish, failSession, getClients, renewOidc, serial]);
  refreshRef.current = performRefresh;

  React.useEffect(() => {
    mounted.current = true;
    // The callback owns login. Never let restore compete with code redemption.
    if (window.location.pathname !== '/auth/callback' && !bootstrap.current) {
      bootstrap.current = serial(async () => {
        try {
          const { oidc } = getClients();
          const prior = await storage.current.load();
          if (prior && prior.expiresAt > Date.now()) await new ApiService(() => prior.token).listWorkspaces();
          let tokens = await oidc.getTokens();
          if (!tokens) { setState(emptyState); return; }
          if (tokens.expiresAt <= Date.now()) {
            if (!tokens.refreshToken) throw new Error('Session expired. Please sign in again.');
            tokens = await renewOidc(oidc, tokens);
          }
          // The backend revalidates identity and membership on restoration.
          await establish(tokens, prior?.tenantId ?? null);
        } catch (err) { await failSession(err); }
      });
    }
    return () => { mounted.current = false; clearTimer(); };
  }, [clearTimer, establish, failSession, getClients, renewOidc, serial]);

  const handleCallback = React.useCallback(({ code, state: oauthState }: { code: string; state: string }): Promise<void> => {
    const key = `${oauthState}:${code}`;
    if (callback.current?.key === key) return callback.current.promise;
    if (callback.current) return Promise.reject(new Error('A sign-in attempt is already in progress. Start a fresh login.'));
    const promise = serial(async () => {
      try {
        const { oidc } = getClients();
        const expected = window.sessionStorage.getItem(STORAGE_KEYS.pkceState);
        const verifier = window.sessionStorage.getItem(STORAGE_KEYS.pkceVerifier);
        if (!expected || oauthState !== expected || !verifier) throw new Error('Invalid sign-in state. Please start a fresh login.');
        // Mark state consumed before redemption. A replay reuses this promise.
        window.sessionStorage.removeItem(STORAGE_KEYS.pkceState);
        window.sessionStorage.removeItem(STORAGE_KEYS.pkceVerifier);
        await establish(await oidc.exchangeCode(code, verifier), null);
      } catch (err) {
        await failSession(err);
        throw err;
      }
    });
    // Keep the settled promise for this callback, including errors.
    callback.current = { key, promise };
    return promise;
  }, [establish, failSession, getClients, serial]);

  const desktopSigningIn = React.useRef(false);
  const signIn = React.useCallback(() => {
    const desktop = getDesktopBridge();
    if (desktop && (desktopSigningIn.current || signingOut.current)) return;
    if (desktop) desktopSigningIn.current = true;
    void (async () => {
      try {
        const { oidc } = getClients();
        const verifier = randomUrlSafeString(32);
        const oauthState = randomUrlSafeString(16);
        window.sessionStorage.setItem(STORAGE_KEYS.pkceVerifier, verifier);
        window.sessionStorage.setItem(STORAGE_KEYS.pkceState, oauthState);
        const url = oidc.buildAuthorizationUrl(oauthState, await computeCodeChallenge(verifier));
        if (!desktop) { window.location.assign(url); return; }
        callback.current = null;
        const nonce = randomUrlSafeString(32);
        window.sessionStorage.setItem(DESKTOP_NONCE, nonce);
        const target = new URL(url); target.searchParams.set('nonce', nonce);
        const result = await desktop.signIn(target.toString());
        if (result.iss !== getKeycloakIssuer().replace(/\/+$/, '') || result.state !== oauthState || !result.code) throw new Error('Invalid desktop callback.');
        await handleCallback({ code: result.code, state: result.state });
      } catch (err) {
        if (desktop) {
          window.sessionStorage.removeItem(STORAGE_KEYS.pkceState);
          window.sessionStorage.removeItem(STORAGE_KEYS.pkceVerifier);
          callback.current = null;
        }
        setState(s => ({ ...s, error: desktop ? 'Desktop sign-in did not complete. Check identity configuration or try again.' : messageOf(err, 'Could not start sign-in.') }));
      } finally {
        if (desktop) { window.sessionStorage.removeItem(DESKTOP_NONCE); desktopSigningIn.current = false; }
      }
    })();
  }, [getClients, handleCallback]);

  const refreshWorkspaces = React.useCallback(() => serial(async () => {
    if (signingOut.current) return;
    const { api } = getClients();
    const workspaces = await api.listWorkspaces();
    setState(s => ({ ...s, workspaces, activeWorkspace: workspaces.find(w => w.tenantId === s.activeWorkspace?.tenantId) ?? null }));
  }), [getClients, serial]);

  const enterWorkspace = React.useCallback(async (tenantId: string) => {
    pickerOpen.current = false;
    setState(s => ({ ...s, activeWorkspace: null, switchId: tenantId, error: null }));
    try {
      const { api, oidc } = getClients();
      const me = await switchAndVerify(tenantId);
      const workspaces = await api.listWorkspaces();
      const active = workspaces.find(w => w.tenantId === me.tenantId);
      if (!active) throw new Error('The selected workspace is no longer available.');
      if (signingOut.current) return;
      setState({ status: 'authenticated', identity: me.identity, workspaces, activeWorkspace: active, switchId: null, error: null });
      const stored = await storage.current.load();
      const tokens = await oidc.getTokens();
      if (stored) scheduleRefresh(Math.min(stored.expiresAt, tokens?.expiresAt ?? stored.expiresAt));
    } catch (err) {
      setState(s => ({ ...s, activeWorkspace: null, switchId: null, error: messageOf(err, 'Could not enter workspace.') }));
      throw err;
    }
  }, [getClients, scheduleRefresh, switchAndVerify]);

  const switchWorkspace = React.useCallback((tenantId: string) => serial(async () => {
    if (signingOut.current) throw new Error('Signing out.');
    await enterWorkspace(tenantId);
  }), [enterWorkspace, serial]);

  const createWorkspace = React.useCallback((name: string): Promise<CreateWorkspaceResponse> => serial(async () => {
    if (signingOut.current) throw new Error('Signing out.');
    const { api } = getClients();
    const created = await api.createWorkspace({ name });
    // Preserve the created organization in the chooser if entering it fails.
    const workspaces = await api.listWorkspaces();
    setState(s => ({ ...s, workspaces }));
    try { await enterWorkspace(created.organization.tenantId); }
    catch { throw new Error('Workspace created, but entry failed. Select the new workspace from the list.'); }
    return created;
  }), [enterWorkspace, getClients, serial]);

  const openWorkspacePicker = React.useCallback(() => {
    pickerOpen.current = true;
    // This only hides the shell. The next entry always verifies a backend switch.
    setState(s => ({ ...s, activeWorkspace: null, error: null }));
  }, []);

  const signOut = React.useCallback(() => {
    signingOut.current = true;
    clearTimer();
    setState({ ...emptyState, status: 'loading' });
    return serial(async () => {
      const desktop = getDesktopBridge();
      let logoutUrl: string | null = null;
      try {
        const { oidc, api } = getClients();
        // Capture the ID token BEFORE clearing storage. It is used only as the
        // OIDC RP-initiated logout hint, never logged or sent to our API.
        if (!desktop) {
          const tokens = await oidc.getTokens();
          const url = new URL(oidc.buildEndSessionUrl(window.location.origin + '/'));
          if (tokens?.idToken) url.searchParams.set('id_token_hint', tokens.idToken);
          logoutUrl = url.toString();
        }
        try { await api.logout(); } catch { /* clear local state regardless */ }
      } catch { /* still clear local state */ }
      try { await clients.current?.oidc.clearTokens(); } catch { /* continue cleanup */ }
      await storage.current.clear();
      window.sessionStorage.removeItem(STORAGE_KEYS.pkceState);
      window.sessionStorage.removeItem(STORAGE_KEYS.pkceVerifier);
      callback.current = null;
      pickerOpen.current = false;
      if (desktop) {
        window.sessionStorage.removeItem(DESKTOP_NONCE);
        let completed = false;
        try { completed = await desktop.signOut(); } catch { /* local logout already completed */ }
        signingOut.current = false;
        setState({ ...emptyState, error: completed ? null : 'Signed out locally. System-browser Keycloak logout was not confirmed.' });
        return;
      }
      // Do not expose a sign-in button while the browser is navigating to logout.
      if (logoutUrl) {
        try { window.location.replace(logoutUrl); return; } catch { /* show sign-in */ }
      }
      signingOut.current = false;
      setState(emptyState);
    });
  }, [clearTimer, getClients, serial]);

  const value: AuthContextValue = { ...state, signIn, handleCallback, createWorkspace, switchWorkspace, refreshWorkspaces, openWorkspacePicker, signOut, clearError, runSessionRequest };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useIdentity(): AuthenticatedIdentity | null { return useAuth().identity; }
export function useMeContext(): MeResponse | null {
  const { identity, activeWorkspace } = useAuth();
  return identity && activeWorkspace ? { identity, tenantId: activeWorkspace.tenantId } : null;
}
