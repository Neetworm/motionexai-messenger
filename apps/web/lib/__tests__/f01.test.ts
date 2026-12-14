import { strict as assert } from 'node:assert';
import { it } from 'vitest';
import { ApiClientError, canChangeRole, canManageInvitationRole, type MemberProfile, type ChannelView, type DepartmentView, type TeamView } from '@motionexai/contracts';
import { WorkspaceApi, type SessionExpectation, type SessionRequestRunner } from '../workspace-api';
import { executeSessionRequest, type SessionSnapshot } from '../workspace-session';
import { loadWorkspace, canManageScope, canManageChannel, eligiblePublicScope, activeTeam, scopeKey, type WorkspaceData } from '../workspace-data';
// Deliberately different global user and organization membership identifiers.
const employee: MemberProfile = { membershipId: 'membership-a', userId: 'user-a', tenantId: 'tenant-a', displayName: 'Employee A', email: 'employee@example.invalid', status: 'active', role: 'manager' };
const department: DepartmentView = { departmentId: 'department-a', tenantId: 'tenant-a', name: 'Engineering', description: null, status: 'active', createdAt: 1, updatedAt: 1 };
const team: TeamView = { teamId: 'team-a', departmentId: department.departmentId, tenantId: 'tenant-a', name: 'Backend', description: null, status: 'active', createdAt: 1, updatedAt: 1 };
const channel: ChannelView = { channelId: 'channel-a', tenantId: 'tenant-a', name: 'Engineering', description: null, visibility: 'public', departmentId: department.departmentId, teamId: team.teamId, isDefault: false, isJoined: true, status: 'active', createdBy: employee.userId, createdAt: 1, updatedAt: 1 };
const snapshot = (): WorkspaceData => ({ members: [employee], self: employee, departments: [department], teams: [team], channels: [channel], assignments: { [scopeKey('department', department.departmentId)]: { members: [], managers: [employee.membershipId] } } });
const forbidden = () => new ApiClientError({ status: 403, code: 'FORBIDDEN', message: 'Forbidden', requestId: 'test' });
it('maps all F-01 operations to accepted paths, methods, bodies and authentication', async () => {
    const oldFetch = globalThis.fetch;
    const oldBase = process.env.NEXT_PUBLIC_API_BASE_URL;
    process.env.NEXT_PUBLIC_API_BASE_URL = 'http://localhost:3001/v1';
    const calls: {
        path: string;
        method: string;
        body: unknown;
        headers: Headers;
        cache: RequestCache | undefined;
    }[] = [];
    const expectations: SessionExpectation[] = [];
    const runner: SessionRequestRunner = async (expected, task) => { expectations.push(expected); return task('test-api-token', expected.oidcProof ? 'test-oidc-proof' : null); };
    globalThis.fetch = async (input, init) => {
        calls.push({ path: new URL(String(input)).pathname + new URL(String(input)).search, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init?.headers), cache: init?.cache });
        return new Response(JSON.stringify({ tenantId: 'tenant-a', userId: 'user-a', status: 'active' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    try {
        const api = new WorkspaceApi(runner, 'user-a', 'tenant-a');
        const rows: [
            string,
            string,
            unknown,
            () => Promise<unknown>
        ][] = [
            ['GET', '/v1/members', undefined, () => api.members()],
            ['PATCH', '/v1/members/membership-a/role', { role: 'member' }, () => api.role(employee.membershipId, { role: 'member' })],
            ['POST', '/v1/members/membership-a/suspend', undefined, () => api.suspend(employee.membershipId)],
            ['POST', '/v1/members/membership-a/reactivate', undefined, () => api.reactivate(employee.membershipId)],
            ['GET', '/v1/invitations', undefined, () => api.invitations()],
            ['POST', '/v1/invitations', { email: 'employee@example.invalid', role: 'member' }, () => api.invite({ email: 'employee@example.invalid', role: 'member' })],
            ['POST', '/v1/invitations/invite-a/revoke', undefined, () => api.revokeInvitation('invite-a')],
            ['GET', '/v1/departments', undefined, () => api.departments()],
            ['POST', '/v1/departments', { name: 'Engineering' }, () => api.createDepartment({ name: 'Engineering' })],
            ['PATCH', '/v1/departments/department-a', { name: 'New name' }, () => api.updateScope('department', department.departmentId, { name: 'New name' })],
            ['POST', '/v1/departments/department-a/archive', undefined, () => api.archiveScope('department', department.departmentId)],
            ['GET', '/v1/departments/department-a/assignments', undefined, () => api.assignments('department', department.departmentId)],
            ['GET', '/v1/teams', undefined, () => api.teams()],
            ['POST', '/v1/teams', { departmentId: department.departmentId, name: 'Backend' }, () => api.createTeam({ departmentId: department.departmentId, name: 'Backend' })],
            ['PATCH', '/v1/teams/team-a', { description: null }, () => api.updateScope('team', team.teamId, { description: null })],
            ['POST', '/v1/teams/team-a/archive', undefined, () => api.archiveScope('team', team.teamId)],
            ['GET', '/v1/teams/team-a/assignments', undefined, () => api.assignments('team', team.teamId)],
            ['GET', '/v1/channels', undefined, () => api.channels()],
            ['GET', '/v1/channels/channel-a', undefined, () => api.channel(channel.channelId)],
            ['POST', '/v1/channels', { name: 'Private', visibility: 'private', departmentId: null, teamId: null }, () => api.createChannel({ name: 'Private', visibility: 'private', departmentId: null, teamId: null })],
            ['PATCH', '/v1/channels/channel-a', { name: 'New name' }, () => api.updateChannel(channel.channelId, { name: 'New name' })],
            ['POST', '/v1/channels/channel-a/archive', undefined, () => api.archiveChannel(channel.channelId)],
            ['POST', '/v1/channels/channel-a/join', undefined, () => api.join(channel.channelId)],
            ['POST', '/v1/channels/channel-a/leave', undefined, () => api.leave(channel.channelId)],
            ['GET', '/v1/channels/channel-a/members', undefined, () => api.channelMembers(channel.channelId)],
            ['POST', '/v1/channels/channel-a/members', { membershipId: employee.membershipId }, () => api.channelAssign(channel.channelId, employee.membershipId, true)],
            ['DELETE', '/v1/channels/channel-a/members', { membershipId: employee.membershipId }, () => api.channelAssign(channel.channelId, employee.membershipId, false)],
            ['GET', '/v1/audit-events?limit=100', undefined, () => api.audit(100)],
        ];
        for (const kind of ['department', 'team'] as const)
            for (const category of ['members', 'managers'] as const)
                for (const add of [true, false]) {
                    const id = kind === 'department' ? department.departmentId : team.teamId;
                    rows.push([add ? 'POST' : 'DELETE', `/v1/${kind}s/${id}/${category}`, { membershipId: employee.membershipId }, () => api.assign(kind, id, category, employee.membershipId, add)]);
                }
        for (const [method, path, body, action] of rows) {
            await action();
            const call = calls.at(-1)!;
            assert.equal(call.path, path);
            assert.equal(call.method, method);
            assert.deepEqual(call.body, body);
            assert.equal(call.cache, 'no-store');
            assert.equal(call.headers.get('authorization'), 'Bearer test-api-token');
            assert.equal(call.headers.get('x-oidc-access-token'), null);
            assert.equal(call.headers.get('x-tenant-id'), null);
            assert.deepEqual(expectations.at(-1), { userId: 'user-a', tenantId: 'tenant-a' });
        }
        assert.equal(calls.length, 36);
        await new WorkspaceApi(runner, 'user-a').accept({ token: 'test-invitation-token' });
        assert.equal(calls.at(-1)?.path, '/v1/invitations/accept');
        assert.equal(calls.at(-1)?.method, 'POST');
        assert.equal(calls.at(-1)?.headers.get('x-oidc-access-token'), 'test-oidc-proof');
        assert.deepEqual(calls.at(-1)?.body, { token: 'test-invitation-token' });
        assert.deepEqual(expectations.at(-1), { userId: 'user-a', oidcProof: true });
        await assert.rejects(new WorkspaceApi(runner, 'user-a').members(), /Select a workspace/);
        globalThis.fetch = async () => new Response(JSON.stringify([{ tenantId: 'tenant-b' }]), { status: 200 });
        await assert.rejects(api.members(), /Workspace response mismatch/);
    }
    finally {
        globalThis.fetch = oldFetch;
        if (oldBase === undefined)
            delete process.env.NEXT_PUBLIC_API_BASE_URL;
        else
            process.env.NEXT_PUBLIC_API_BASE_URL = oldBase;
    }
});
function sessionDeps() {
    const state: SessionSnapshot = { status: 'authenticated', userId: 'user-a', tenantId: 'tenant-a', pickerOpen: false, signingOut: false };
    const session = { token: 'test-api-token', tenantId: 'tenant-a', expiresAt: Date.now() + 60000 };
    const proof = { accessToken: 'test-oidc-proof', expiresAt: Date.now() + 60000 };
    const uncertain: string[] = [];
    return { state, session, proof, uncertain, deps: { snapshot: () => state, loadSession: async () => session, loadOidc: async () => proof, onUncertain: (token: string) => uncertain.push(token) } };
}
it('rejects a stale tenant or identity before dispatch', async () => {
    const f = sessionDeps();
    let sent = false;
    const task = async () => { sent = true; };
    await assert.rejects(executeSessionRequest({ userId: 'user-a', tenantId: 'tenant-b' }, f.deps, task), /Workspace or session changed/);
    await assert.rejects(executeSessionRequest({ userId: 'user-b', tenantId: 'tenant-a' }, f.deps, task), /Workspace or session changed/);
    assert.equal(sent, false);
});
it('rejects a stale token binding even if UI state still matches', async () => {
    const f = sessionDeps();
    f.session.tenantId = 'tenant-b';
    let sent = false;
    await assert.rejects(executeSessionRequest({ userId: 'user-a', tenantId: 'tenant-a' }, f.deps, async () => { sent = true; }), /Session is not ready/);
    assert.equal(sent, false);
});
it('rechecks after asynchronous storage reads and ignores cancelled queued work', async () => {
    const f = sessionDeps();
    let sent = false;
    const task = async () => { sent = true; };
    f.deps.loadSession = async () => { f.state.pickerOpen = true; return f.session; };
    await assert.rejects(executeSessionRequest({ userId: 'user-a', tenantId: 'tenant-a' }, f.deps, task), /Workspace or session changed/);
    f.state.pickerOpen = false;
    const c = new AbortController();
    c.abort();
    await assert.rejects(executeSessionRequest({ userId: 'user-a', tenantId: 'tenant-a' }, f.deps, task, c.signal), /Workspace or session changed/);
    assert.equal(sent, false);
});
it('allows global invitation acceptance while the picker is open, but requires fresh proof', async () => {
    const f = sessionDeps();
    f.state.pickerOpen = true;
    f.state.tenantId = null;
    const result = await executeSessionRequest({ userId: 'user-a', oidcProof: true }, f.deps, async (token, proof) => [token, proof]);
    assert.deepEqual(result, ['test-api-token', 'test-oidc-proof']);
    f.proof.expiresAt = Date.now() - 1;
    await assert.rejects(executeSessionRequest({ userId: 'user-a', oidcProof: true }, f.deps, async () => null), /Current Keycloak identity proof/);
});
it('rejects expired application sessions and signing-out state', async () => {
    const f = sessionDeps();
    f.session.expiresAt = 0;
    await assert.rejects(executeSessionRequest({ userId: 'user-a', tenantId: 'tenant-a' }, f.deps, async () => null), /Session is not ready/);
    f.session.expiresAt = Date.now() + 1000;
    f.state.signingOut = true;
    await assert.rejects(executeSessionRequest({ userId: 'user-a', tenantId: 'tenant-a' }, f.deps, async () => null), /Workspace or session changed/);
});
it('marks ambiguous network failures for session-rebinding protection, not normal 403 responses', async () => {
    const f = sessionDeps();
    const expected = { userId: 'user-a', tenantId: 'tenant-a' };
    await assert.rejects(executeSessionRequest(expected, f.deps, async () => { throw forbidden(); }));
    assert.deepEqual(f.uncertain, []);
    await assert.rejects(executeSessionRequest(expected, f.deps, async () => { throw new ApiClientError({ status: 0, code: 'INTERNAL_ERROR', message: 'timeout', requestId: 'unknown' }); }));
    assert.deepEqual(f.uncertain, ['test-api-token']);
});
it('uses membership IDs and exact team scope, not parent department or global user ID', () => {
    const data = snapshot();
    assert.equal(canManageScope(data, 'department', department.departmentId), true);
    assert.equal(canManageScope(data, 'team', team.teamId), false);
    assert.equal(eligiblePublicScope(data, employee, department.departmentId, team.teamId), false);
    assert.equal(canManageChannel(data, channel), false);
    const scoped = { ...data, assignments: { ...data.assignments, [scopeKey('team', team.teamId)]: { members: [], managers: [employee.membershipId] } } };
    assert.equal(eligiblePublicScope(scoped, employee, department.departmentId, team.teamId), true);
    assert.equal(canManageChannel(scoped, channel), true);
    const wrong = { ...data, assignments: { [scopeKey('department', department.departmentId)]: { members: [], managers: [employee.userId] } } };
    assert.equal(canManageScope(wrong, 'department', department.departmentId), false);
});
it('denies private nonparticipants, protects General, and blocks inactive scope controls', () => {
    const data = { ...snapshot(), self: { ...employee, role: 'admin' as const } };
    assert.equal(canManageChannel(data, { ...channel, visibility: 'private', isJoined: false }), false);
    assert.equal(canManageChannel(data, { ...channel, visibility: 'private', isJoined: true }), true);
    assert.equal(canManageChannel(data, { ...channel, isDefault: true }), false);
    assert.equal(canManageChannel({ ...data, departments: [{ ...department, status: 'archived' }] }, channel), false);
    assert.equal(activeTeam({ ...data, departments: [{ ...department, status: 'archived' }] }, team), false);
});
it('does not treat a demoted manager assignment as current management authority', () => {
    const data = { ...snapshot(), self: { ...employee, role: 'member' as const } };
    assert.equal(canManageScope(data, 'department', department.departmentId), false);
    assert.equal(eligiblePublicScope(data, data.self, department.departmentId, null), false);
    assert.equal(canChangeRole('admin', 'member', 'admin'), false);
    assert.equal(canChangeRole('owner', 'member', 'owner'), false);
    assert.equal(canManageInvitationRole('admin', 'admin'), false);
});
function fakeApi(overrides: Partial<Pick<WorkspaceApi, 'members' | 'departments' | 'teams' | 'channels' | 'assignments'>> = {}): WorkspaceApi {
    return { members: async () => [employee], departments: async () => [department], teams: async () => [team], channels: async () => [channel], assignments: async (kind: 'department' | 'team') => { if (kind === 'team')
            throw forbidden(); return { members: [], managers: [employee.membershipId] }; }, ...overrides } as unknown as WorkspaceApi;
}
it('loads only manager assignment scopes the API actually permits', async () => {
    const data = await loadWorkspace(fakeApi(), 'tenant-a', 'user-a', new AbortController().signal);
    assert.deepEqual(Object.keys(data.assignments), ['department:department-a']);
    assert.equal(data.self.membershipId, employee.membershipId);
    assert.equal(canManageScope(data, 'team', team.teamId), false);
});
it('rejects cross-tenant rows and missing/revoked membership instead of presenting stale data', async () => {
    const signal = new AbortController().signal;
    await assert.rejects(loadWorkspace(fakeApi({ channels: async () => [{ ...channel, tenantId: 'tenant-b' }] }), 'tenant-a', 'user-a', signal), /Workspace response mismatch/);
    await assert.rejects(loadWorkspace(fakeApi({ members: async () => [{ ...employee, status: 'suspended' }] }), 'tenant-a', 'user-a', signal), /active workspace membership/);
});
it('does not request assignment lists as an ordinary employee', async () => {
    let requested = false;
    const data = await loadWorkspace(fakeApi({ members: async () => [{ ...employee, role: 'member' }], assignments: async () => { requested = true; throw forbidden(); } }), 'tenant-a', 'user-a', new AbortController().signal);
    assert.equal(requested, false);
    assert.equal(data.self.role, 'member');
    assert.deepEqual(data.assignments, {});
});
