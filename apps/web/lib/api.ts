/**
 * Typed MotionexAI API service.
 *
 * A thin, typed wrapper over `@motionexai/api-client` that exposes exactly the
 * pilot endpoints (auth session, logout, workspace listing/creation/switch,
 * and the current identity). It centralizes request construction so no page
 * hand-rolls fetch calls, and it maps typed `ApiClientError`s for the UI.
 */
import { ApiClient } from '@motionexai/api-client';
import {
  ApiClientError,
  AUTH_PATHS,
  type CreateWorkspaceRequest,
  type CreateWorkspaceResponse,
  type MeResponse,
  type SessionResponse,
  type TenantSwitchRequest,
  type TenantSwitchResponse,
  type WorkspaceListResponse,
} from '@motionexai/contracts';
import { getApiBaseUrl } from './env';

export { ApiClientError };

export class ApiService {
  private readonly client: ApiClient;

  constructor(getToken: () => string | null | Promise<string | null>) {
    this.client = new ApiClient({ baseUrl: getApiBaseUrl(), getToken, timeoutMs: 20_000 });
  }

  /** Exchange a Keycloak OIDC access token for a MotionexAI API session. */
  async getSession(oidcAccessToken: string): Promise<SessionResponse> {
    const res = await this.client.request<SessionResponse>(AUTH_PATHS.session, {
      method: 'GET',
      headers: { Authorization: `Bearer ${oidcAccessToken}` },
    });
    return res.data;
  }

  /** Revoke the current MotionexAI API session (logout). */
  async logout(): Promise<void> {
    await this.client.request<void>(AUTH_PATHS.logout, { method: 'POST' });
  }

  /** List the authenticated user's active workspaces. */
  async listWorkspaces(): Promise<WorkspaceListResponse> {
    const res = await this.client.request<WorkspaceListResponse>(
      AUTH_PATHS.workspaceList,
      { method: 'GET' },
    );
    return res.data;
  }

  /** Create a workspace; the authenticated user becomes the owner. */
  async createWorkspace(body: CreateWorkspaceRequest): Promise<CreateWorkspaceResponse> {
    const res = await this.client.request<CreateWorkspaceResponse>(
      AUTH_PATHS.workspaceCreate,
      { method: 'POST', body },
    );
    return res.data;
  }

  /** Switch the session to a workspace, re-issuing the session token. */
  async switchTenant(body: TenantSwitchRequest): Promise<TenantSwitchResponse> {
    const res = await this.client.request<TenantSwitchResponse>(
      AUTH_PATHS.tenantSwitch,
      { method: 'POST', body },
    );
    return res.data;
  }

  /** Fetch the authenticated identity and selected tenant context. */
  async getMe(): Promise<MeResponse> {
    const res = await this.client.request<MeResponse>(AUTH_PATHS.me, { method: 'GET' });
    return res.data;
  }
}
