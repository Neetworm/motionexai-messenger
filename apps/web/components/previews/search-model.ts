import type { WorkspaceData } from '@/lib/workspace-data';

export type SearchTarget = 'directory' | 'departments' | 'teams' | 'channels';
export type SearchCategory = 'all' | 'people' | 'structure' | 'channels';
export interface SearchHit { key: string; category: Exclude<SearchCategory, 'all'>; title: string; detail: string; target: SearchTarget; channelId?: string }

/** Filter only the current F-01 authorized snapshot. No index, persistence or network calls. */
export function searchSnapshot(data: WorkspaceData, tenantId: string, query: string, category: SearchCategory): SearchHit[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length || data.self.tenantId !== tenantId || data.self.status !== 'active') return [];
  // Fail closed for a mixed-tenant snapshot, even if provided by mistake.
  if ([...data.members, ...data.departments, ...data.teams, ...data.channels].some(row => row.tenantId !== tenantId)) return [];
  const departments = data.departments.filter(d => d.status === 'active');
  const activeDepartments = new Set(departments.map(d => d.departmentId));
  const teams = data.teams.filter(t => t.status === 'active' && activeDepartments.has(t.departmentId));
  const activeTeams = new Set(teams.map(t => t.teamId));
  const hits: SearchHit[] = [
    ...data.members.filter(m => m.status === 'active').map((m): SearchHit => ({ key: `person:${m.membershipId}`, category: 'people', title: m.displayName, detail: [m.email, m.role].filter(Boolean).join(' · '), target: 'directory' })),
    ...departments.map((d): SearchHit => ({ key: `department:${d.departmentId}`, category: 'structure', title: d.name, detail: 'Department', target: 'departments' })),
    ...teams.map((t): SearchHit => ({ key: `team:${t.teamId}`, category: 'structure', title: t.name, detail: 'Team', target: 'teams' })),
    // Private-channel search requires fresh per-result authorization in the future backend.
    ...data.channels.filter(c => c.visibility === 'public' && c.status === 'active' && (!c.departmentId || activeDepartments.has(c.departmentId)) && (!c.teamId || activeTeams.has(c.teamId))).map((c): SearchHit => ({ key: `channel:${c.channelId}`, category: 'channels', title: `#${c.name}`, detail: 'Public channel', target: 'channels', channelId: c.channelId })),
  ];
  return hits.filter(h => (category === 'all' || h.category === category) && terms.every(term => `${h.title} ${h.detail}`.toLowerCase().includes(term)));
}
