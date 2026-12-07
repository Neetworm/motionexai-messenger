/** F-01 adapter. No new endpoints or trusted client-supplied tenant headers. */
import { ApiClient } from '@motionexai/api-client';
import * as C from '@motionexai/contracts';
import { getApiBaseUrl } from './env';
export interface SessionExpectation {
    userId: string;
    tenantId?: string;
    oidcProof?: boolean;
}
export type SessionRequestRunner = <T>(expected: SessionExpectation, task: (token: string, oidc: string | null) => Promise<T>, signal?: AbortSignal) => Promise<T>;
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
export type ScopeKind = 'department' | 'team';
export class WorkspaceApi {
    constructor(private readonly run: SessionRequestRunner, private readonly userId: string, private readonly tenantId?: string) { }
    private request<T>(path: string, method: Method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
        if (!this.tenantId)
            return Promise.reject(new Error('Select a workspace first.'));
        return this.run({ userId: this.userId, tenantId: this.tenantId }, async (token) => {
            // Do not abort a dispatched request: the provider must retain the session
            // queue until the response settles. Cancellation applies to queued work.
            const client = new ApiClient({ baseUrl: getApiBaseUrl(), getToken: () => token, timeoutMs: 20000 });
            const result = await client.request<T>(path, { method, body });
            // Defense-in-depth: never render a returned tenant-owned row for a
            // different workspace even if a future API regression returned one.
            const rows: unknown[] = Array.isArray(result.data) ? result.data : [result.data];
            if (rows.some(row => typeof row === 'object' && row !== null && 'tenantId' in row && row.tenantId !== this.tenantId)) {
                throw new Error('Workspace response mismatch. Re-enter the workspace.');
            }
            return result.data;
        }, signal);
    }
    members(signal?: AbortSignal) { return this.request<C.MemberListResponse>(C.MEMBER_PATHS.list, 'GET', undefined, signal); }
    role(id: string, body: C.ChangeMemberRoleRequest) { return this.request<C.ChangeMemberRoleResponse>(C.MEMBER_PATHS.role(id), 'PATCH', body); }
    suspend(id: string) { return this.request<C.SuspendMemberResponse>(C.MEMBER_PATHS.suspend(id), 'POST'); }
    reactivate(id: string) { return this.request<C.ReactivateMemberResponse>(C.MEMBER_PATHS.reactivate(id), 'POST'); }
    revoke(id: string) { return this.request<C.RevokeMemberResponse>(C.MEMBER_PATHS.revoke(id), 'POST'); }
    invitations(signal?: AbortSignal) { return this.request<C.InvitationListResponse>(C.INVITATION_PATHS.list, 'GET', undefined, signal); }
    invite(body: C.CreateInvitationRequest) { return this.request<C.CreateInvitationResponse>(C.INVITATION_PATHS.create, 'POST', body); }
    revokeInvitation(id: string) { return this.request<C.RevokeInvitationResponse>(C.INVITATION_PATHS.revoke(id), 'POST'); }
    accept(body: C.AcceptInvitationRequest) {
        return this.run({ userId: this.userId, oidcProof: true }, async (token, proof) => {
            if (!proof)
                throw new Error('Verified Keycloak identity required.');
            const client = new ApiClient({ baseUrl: getApiBaseUrl(), getToken: () => token, timeoutMs: 20000 });
            const accepted = (await client.request<C.AcceptInvitationResponse>(C.INVITATION_PATHS.accept, {
                method: 'POST', body, headers: { [C.INVITATION_OIDC_PROOF_HEADER]: proof },
            })).data;
            if (accepted.userId !== this.userId || accepted.status !== 'active')
                throw new Error('Invitation response could not be verified. Refresh workspaces before retrying.');
            return accepted;
        });
    }
    departments(signal?: AbortSignal) { return this.request<C.DepartmentListResponse>(C.DEPARTMENT_PATHS.list, 'GET', undefined, signal); }
    teams(signal?: AbortSignal) { return this.request<C.TeamListResponse>(C.TEAM_PATHS.list, 'GET', undefined, signal); }
    createDepartment(body: C.CreateDepartmentRequest) { return this.request<C.CreateDepartmentResponse>(C.DEPARTMENT_PATHS.create, 'POST', body); }
    createTeam(body: C.CreateTeamRequest) { return this.request<C.CreateTeamResponse>(C.TEAM_PATHS.create, 'POST', body); }
    updateScope(kind: ScopeKind, id: string, body: C.UpdateDepartmentRequest | C.UpdateTeamRequest) {
        return kind === 'department' ? this.request<C.UpdateDepartmentResponse>(C.DEPARTMENT_PATHS.update(id), 'PATCH', body) : this.request<C.UpdateTeamResponse>(C.TEAM_PATHS.update(id), 'PATCH', body);
    }
    archiveScope(kind: ScopeKind, id: string) {
        return kind === 'department' ? this.request<C.ArchiveDepartmentResponse>(C.DEPARTMENT_PATHS.archive(id), 'POST') : this.request<C.ArchiveTeamResponse>(C.TEAM_PATHS.archive(id), 'POST');
    }
    assignments(kind: ScopeKind, id: string, signal?: AbortSignal) {
        const paths = kind === 'department' ? C.DEPARTMENT_PATHS : C.TEAM_PATHS;
        return this.request<C.OrganizationalAssignmentListResponse>(paths.assignments(id), 'GET', undefined, signal);
    }
    assign(kind: ScopeKind, id: string, category: 'members' | 'managers', membershipId: string, add: boolean) {
        const paths = kind === 'department' ? C.DEPARTMENT_PATHS : C.TEAM_PATHS;
        const body: C.AddDepartmentMemberRequest = { membershipId };
        return this.request<C.AddDepartmentMemberResponse | C.RemoveDepartmentMemberResponse | C.AddDepartmentManagerResponse | C.RemoveDepartmentManagerResponse | C.AddTeamMemberResponse | C.RemoveTeamMemberResponse | C.AddTeamManagerResponse | C.RemoveTeamManagerResponse>(paths[category](id), add ? 'POST' : 'DELETE', body);
    }
    channels(signal?: AbortSignal) { return this.request<C.ChannelListResponse>(C.CHANNEL_PATHS.list, 'GET', undefined, signal); }
    channel(id: string, signal?: AbortSignal) { return this.request<C.ChannelView>(C.CHANNEL_PATHS.detail(id), 'GET', undefined, signal); }
    createChannel(body: C.CreateChannelRequest) { return this.request<C.CreateChannelResponse>(C.CHANNEL_PATHS.create, 'POST', body); }
    updateChannel(id: string, body: C.UpdateChannelRequest) { return this.request<C.UpdateChannelResponse>(C.CHANNEL_PATHS.update(id), 'PATCH', body); }
    archiveChannel(id: string) { return this.request<C.ArchiveChannelResponse>(C.CHANNEL_PATHS.archive(id), 'POST'); }
    join(id: string) { return this.request<C.JoinChannelResponse>(C.CHANNEL_PATHS.join(id), 'POST'); }
    leave(id: string) { return this.request<C.LeaveChannelResponse>(C.CHANNEL_PATHS.leave(id), 'POST'); }
    channelMembers(id: string, signal?: AbortSignal) { return this.request<C.ChannelMemberListResponse>(C.CHANNEL_PATHS.members(id), 'GET', undefined, signal); }
    channelAssign(id: string, membershipId: string, add: boolean) {
        const body: C.AddChannelMemberRequest = { membershipId };
        return this.request<C.AddChannelMemberResponse | C.RemoveChannelMemberResponse>(C.CHANNEL_PATHS.members(id), add ? 'POST' : 'DELETE', body);
    }
    audit(limit = 100, signal?: AbortSignal) { return this.request<readonly C.AuditEvent[]>(`${C.AUDIT_PATHS.list}?limit=${limit}`, 'GET', undefined, signal); }
}
export function errorMessage(err: unknown): string {
    if (err instanceof C.ApiClientError) {
        if (err.status === 401)
            return 'Authentication expired or identity proof was rejected. Sign in again or retry after session renewal.';
        if (err.status === 403)
            return 'Access denied. Your role, workspace or resource permissions may have changed.';
        if (err.status === 404)
            return 'Resource not found or no longer accessible.';
        if (err.status === 0)
            return 'Connection failed or timed out. The outcome may be unknown; refresh before retrying a change.';
        if (err.status === 400 && err.message === 'Request failed with status 400')
            return 'The server rejected the request. Check the form, current assignments and member eligibility.';
        if (err.status === 409)
            return 'This change conflicts with an existing record. Refresh and check the current state.';
        return `${err.message}${err.requestId !== 'unknown' ? ` (Request ${err.requestId})` : ''}`;
    }
    return err instanceof Error ? err.message : 'Something went wrong. Please retry.';
}
