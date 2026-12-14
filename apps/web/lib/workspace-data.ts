import { ApiClientError, parseRole, type MemberProfile, type DepartmentView, type TeamView, type ChannelView, type OrganizationalAssignmentListResponse, type Role } from '@motionexai/contracts';
import type { ScopeKind, WorkspaceApi } from './workspace-api';
export interface WorkspaceData {
    members: readonly MemberProfile[];
    departments: readonly DepartmentView[];
    teams: readonly TeamView[];
    channels: readonly ChannelView[];
    self: MemberProfile;
    assignments: Readonly<Record<string, OrganizationalAssignmentListResponse>>;
}
export const scopeKey = (kind: ScopeKind, id: string) => `${kind}:${id}`;
export const isAdmin = (role: Role) => role === 'owner' || role === 'admin';
export const activeTeam = (data: WorkspaceData, team: TeamView) => team.status === 'active' && data.departments.some(d => d.departmentId === team.departmentId && d.status === 'active');
export function canManageScope(data: WorkspaceData, kind: ScopeKind, id: string): boolean {
    return isAdmin(data.self.role) || (data.self.role === 'manager' && !!data.assignments[scopeKey(kind, id)]?.managers.includes(data.self.membershipId));
}
export function eligiblePublicScope(data: WorkspaceData, person: MemberProfile, departmentId: string | null, teamId: string | null): boolean {
    if (!departmentId && !teamId)
        return true;
    const assignment = data.assignments[teamId ? scopeKey('team', teamId) : scopeKey('department', departmentId!)];
    return !!assignment && (assignment.members.includes(person.membershipId) || (person.role === 'manager' && assignment.managers.includes(person.membershipId)));
}
export function canManageChannel(data: WorkspaceData, channel: ChannelView): boolean {
    if (channel.isDefault || channel.status !== 'active' || (channel.visibility === 'private' && !channel.isJoined))
        return false;
    if (channel.teamId && !data.teams.some(t => t.teamId === channel.teamId && activeTeam(data, t)))
        return false;
    if (channel.departmentId && !data.departments.some(d => d.departmentId === channel.departmentId && d.status === 'active'))
        return false;
    if (isAdmin(data.self.role))
        return true;
    return data.self.role === 'manager' && channel.createdBy === data.self.userId && channel.isJoined &&
        (channel.teamId ? canManageScope(data, 'team', channel.teamId) : !!channel.departmentId && canManageScope(data, 'department', channel.departmentId));
}
/** No persistent cache. Role and membership are derived from the returned directory. */
export async function loadWorkspace(api: WorkspaceApi, tenantId: string, userId: string, signal: AbortSignal): Promise<WorkspaceData> {
    const [members, departments, teams, channels] = await Promise.all([api.members(signal), api.departments(signal), api.teams(signal), api.channels(signal)]);
    if ([...members, ...departments, ...teams, ...channels].some(row => row.tenantId !== tenantId))
        throw new Error('Workspace response mismatch. Re-enter the workspace.');
    const self = members.find(m => m.userId === userId && m.status === 'active');
    if (!self || !parseRole(self.role))
        throw new Error('Your active workspace membership could not be verified.');
    const assignments: Record<string, OrganizationalAssignmentListResponse> = {};
    if (isAdmin(self.role) || self.role === 'manager') {
        const scopes: [
            ScopeKind,
            string
        ][] = [...departments.map(d => ['department', d.departmentId] as [
                ScopeKind,
                string
            ]), ...teams.map(t => ['team', t.teamId] as [
                ScopeKind,
                string
            ])];
        for (const [kind, id] of scopes) {
            if (signal.aborted)
                throw new Error('Workspace request cancelled.');
            try {
                assignments[scopeKey(kind, id)] = await api.assignments(kind, id, signal);
            }
            catch (err) {
                // Managers may discover organizational units but cannot read their
                // assignments unless explicitly assigned. Never infer authority from role.
                if (self.role === 'manager' && err instanceof ApiClientError && (err.status === 403 || err.status === 404))
                    continue;
                throw err;
            }
        }
    }
    return { members, departments, teams, channels, self, assignments };
}
