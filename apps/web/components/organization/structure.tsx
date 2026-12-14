'use client';
import * as React from 'react';
import type { DepartmentView, TeamView, MemberProfile } from '@motionexai/contracts';
import { type WorkspaceApi, type ScopeKind } from '@/lib/workspace-api';
import { type WorkspaceData, isAdmin, activeTeam, scopeKey, canManageScope } from '@/lib/workspace-data';
import { PageTitle, Panel, Button, NameForm, AssignmentEditor, Status, Empty, selectClass, type Mutate } from './common';
type Scope = DepartmentView | TeamView;
const idOf = (row: Scope) => 'teamId' in row ? row.teamId : row.departmentId;
function ScopeDetail({ row, kind, data, api, mutate }: {
    row: Scope;
    kind: ScopeKind;
    data: WorkspaceData;
    api: WorkspaceApi;
    mutate: Mutate;
}) {
    const id = idOf(row);
    const active = row.status === 'active' && (!('teamId' in row) || activeTeam(data, row));
    const assigned = data.assignments[scopeKey(kind, id)];
    const canEdit = active && canManageScope(data, kind, id) && !!assigned;
    const ordinary = (p: MemberProfile) => isAdmin(data.self.role) || p.role === 'member';
    return <div className="space-y-4"><Panel title={row.name} detail={row.description ?? 'No description provided.'}><div className="flex flex-wrap gap-2"><Status value={active ? 'active' : row.status === 'archived' ? 'archived' : 'inactive parent'}/>{'teamId' in row && <span className="text-sm text-slate-500">Department: {data.departments.find(d => d.departmentId === row.departmentId)?.name ?? 'Unavailable'}</span>}</div>
    {canEdit && <><NameForm initial={row} label="Save changes" onSubmit={(name, description) => mutate(`${kind} updated.`, () => api.updateScope(kind, id, { name, description: description || null }))}/><div className="border-t pt-3"><Button type="button" variant="destructive" onClick={() => { if (window.confirm(`Archive ${row.name}? History is preserved but its scope will become inactive.`))
        void mutate(`${kind} archived.`, () => api.archiveScope(kind, id)); }}>Archive {kind}</Button></div></>}
    {!canEdit && <p className="text-sm text-slate-500">{active ? 'Read-only organizational details.' : 'Archived or inactive scope. Historical assignments are preserved.'}</p>}
  </Panel>{assigned && <Panel title="Assignments" detail="Membership IDs are organization-specific. Manager assignments do not grant tenant-level roles."><AssignmentEditor title="Members" ids={assigned.members} members={data.members} eligible={ordinary} canRemove={p => !!p && ordinary(p) || isAdmin(data.self.role)} editable={canEdit} onChange={(membershipId, add) => mutate(add ? 'Member assigned.' : 'Member removed.', () => api.assign(kind, id, 'members', membershipId, add))}/><div className="border-t pt-4"><AssignmentEditor title="Managers" ids={assigned.managers} members={data.members} eligible={p => p.role === 'manager'} canRemove={() => true} editable={canEdit && isAdmin(data.self.role)} onChange={(membershipId, add) => mutate(add ? 'Manager appointed.' : 'Manager removed.', () => api.assign(kind, id, 'managers', membershipId, add))}/></div></Panel>}
  {!assigned && <Empty>Assignment details are available to owner/admin and explicitly assigned managers only.</Empty>}</div>;
}
export function Structure({ kind, data, api, mutate, selected, onSelect }: {
    kind: ScopeKind;
    data: WorkspaceData;
    api: WorkspaceApi;
    mutate: Mutate;
    selected: string;
    onSelect: (id: string) => void;
}) {
    const [department, setDepartment] = React.useState('');
    const [creating, setCreating] = React.useState(false);
    const [query, setQuery] = React.useState('');
    const departments = data.departments.filter(d => d.status === 'active');
    const rows: readonly Scope[] = kind === 'department' ? data.departments : data.teams;
    const current = rows.find(row => idOf(row) === selected);
    const filtered = rows.filter(row => row.name.toLowerCase().includes(query.trim().toLowerCase()));
    const title = kind === 'department' ? 'Departments' : 'Teams';
    return <><PageTitle title={title} detail={kind === 'department' ? 'Organize employees into departments and assign managers.' : 'Manage teams inside active departments.'} action={isAdmin(data.self.role) ? <Button type="button" onClick={() => setCreating(x => !x)}>{creating ? 'Cancel' : 'Create ' + kind}</Button> : undefined}/>
    {creating && isAdmin(data.self.role) && <div className="mb-5"><Panel title={`New ${kind}`}><NameForm label={`Create ${kind}`} extra={kind === 'team' ? <label className="block space-y-1 text-sm font-medium">Parent department<select required className={`${selectClass} block w-full`} value={department} onChange={e => setDepartment(e.target.value)}><option value="">Select an active department</option>{departments.map(d => <option key={d.departmentId} value={d.departmentId}>{d.name}</option>)}</select>{departments.length === 0 && <p className="text-xs text-slate-500">Create a department first.</p>}</label> : undefined} onSubmit={async (name, description) => { if (kind === 'team' && !departments.some(d => d.departmentId === department))
        return false; return mutate(`${kind} created.`, async () => { if (kind === 'department') {
        const created = await api.createDepartment({ name, description });
        onSelect(created.departmentId);
    }
    else {
        const created = await api.createTeam({ name, description, departmentId: department });
        onSelect(created.teamId);
    } }); }}/></Panel></div>}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.2fr)]"><Panel title={`${title} (${rows.length})`}><input aria-label={`Search ${title.toLowerCase()}`} className="h-10 w-full rounded-lg border px-3 text-sm" value={query} onChange={e => setQuery(e.target.value)} placeholder={`Search ${title.toLowerCase()}…`}/>{filtered.length === 0 ? <Empty>No matching {title.toLowerCase()}.</Empty> : <ul className="space-y-2">{filtered.map(row => <li key={idOf(row)}><button type="button" aria-pressed={selected === idOf(row)} onClick={() => onSelect(idOf(row))} className={`w-full rounded-xl border p-3 text-left hover:bg-blue-50 ${selected === idOf(row) ? 'border-blue-300 bg-blue-50' : 'border-slate-200'}`}><p className="break-words text-sm font-semibold">{row.name}</p><div className="mt-2 flex flex-wrap gap-2"><Status value={'teamId' in row && !activeTeam(data, row) && row.status === 'active' ? 'inactive parent' : row.status}/>{canManageScope(data, kind, idOf(row)) && <span className="text-xs text-blue-700">Manage</span>}</div></button></li>)}</ul>}</Panel>{current ? <ScopeDetail key={idOf(current)} row={current} kind={kind} data={data} api={api} mutate={mutate}/> : <Empty>Select a {kind} to view details and authorized assignments.</Empty>}</div></>;
}
