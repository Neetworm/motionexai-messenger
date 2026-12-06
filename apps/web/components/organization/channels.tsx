'use client';
import * as React from 'react';
import { Hash, LockKeyhole } from 'lucide-react';
import type { ChannelView, ChannelVisibilityValue, MemberProfile } from '@motionexai/contracts';
import { type WorkspaceApi } from '@/lib/workspace-api';
import { type WorkspaceData, isAdmin, canManageScope, activeTeam, eligiblePublicScope, canManageChannel } from '@/lib/workspace-data';
import { PageTitle, Panel, Button, NameForm, AssignmentEditor, Status, Empty, Loading, Failure, selectClass, useRead, type Mutate } from './common';
type ScopeOption = {
    id: string;
    name: string;
    departmentId: string | null;
    teamId: string | null;
};
function scopeName(data: WorkspaceData, c: ChannelView) {
    return c.teamId ? data.teams.find(t => t.teamId === c.teamId)?.name ?? 'Team scope' : c.departmentId ? data.departments.find(d => d.departmentId === c.departmentId)?.name ?? 'Department scope' : 'Organization-wide';
}
function availableScopes(data: WorkspaceData, visibility: ChannelVisibilityValue): ScopeOption[] {
    const options: ScopeOption[] = [];
    if (isAdmin(data.self.role))
        options.push({ id: 'org', name: 'Organization-wide', departmentId: null, teamId: null });
    for (const d of data.departments)
        if (d.status === 'active' && canManageScope(data, 'department', d.departmentId) && (visibility === 'private' || eligiblePublicScope(data, data.self, d.departmentId, null)))
            options.push({ id: `department:${d.departmentId}`, name: `Department · ${d.name}`, departmentId: d.departmentId, teamId: null });
    for (const t of data.teams)
        if (activeTeam(data, t) && canManageScope(data, 'team', t.teamId) && (visibility === 'private' || eligiblePublicScope(data, data.self, t.departmentId, t.teamId)))
            options.push({ id: `team:${t.teamId}`, name: `Team · ${data.departments.find(d => d.departmentId === t.departmentId)?.name ?? ''} / ${t.name}`, departmentId: t.departmentId, teamId: t.teamId });
    return options;
}
function CreateChannel({ data, api, mutate, onCreated }: {
    data: WorkspaceData;
    api: WorkspaceApi;
    mutate: Mutate;
    onCreated: (id: string) => void;
}) {
    const [visibility, setVisibility] = React.useState<ChannelVisibilityValue>('public');
    const [scope, setScope] = React.useState(isAdmin(data.self.role) ? 'org' : '');
    const options = availableScopes(data, visibility);
    const selected = options.find(o => o.id === scope);
    return <Panel title="Create channel" detail="Public channels are discoverable only within their allowed scope. Private channels require explicit participation.">
    <NameForm label="Create channel" extra={<><label className="block space-y-1 text-sm font-medium">Visibility<select className={`${selectClass} block w-full`} value={visibility} onChange={e => { setVisibility(e.target.value === 'private' ? 'private' : 'public'); setScope(isAdmin(data.self.role) ? 'org' : ''); }}><option value="public">Public</option><option value="private">Private</option></select></label><label className="block space-y-1 text-sm font-medium">Organizational scope<select required className={`${selectClass} block w-full`} value={selected?.id ?? ''} onChange={e => setScope(e.target.value)}><option value="">Select authorized scope</option>{options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>{options.length === 0 && <p className="text-sm text-slate-500">No eligible scopes. Ask your organization administrator to assign you as a manager.</p>}<p className="text-xs text-slate-500">For public scoped channels, creators must themselves belong to the exact department or team. General is reserved.</p></>} onSubmit={async (name, description) => { if (!selected)
        return false; return mutate('Channel created.', async () => { const c = await api.createChannel({ name, description, visibility, departmentId: selected.departmentId, teamId: selected.teamId }); onCreated(c.channelId); }); }}/>
  </Panel>;
}
function ChannelDetail({ id, data, api, mutate, onAccessLost }: {
    id: string;
    data: WorkspaceData;
    api: WorkspaceApi;
    mutate: Mutate;
    onAccessLost: () => void;
}) {
    const load = React.useCallback(async (signal: AbortSignal) => { const [channel, members] = await Promise.all([api.channel(id, signal), api.channelMembers(id, signal)]); if (channel.tenantId !== data.self.tenantId || channel.channelId !== id)
        throw new Error('Channel response mismatch. Refresh the workspace.'); return { channel, members }; }, [api, id, data.self.tenantId]);
    const read = useRead(load, onAccessLost);
    if (read.error)
        return <Failure message={read.error} retry={read.retry}/>;
    if (!read.data)
        return <Loading>Loading authorized channel details…</Loading>;
    const { channel: c, members } = read.data;
    const manage = canManageChannel(data, c);
    const eligible = (p: MemberProfile) => (isAdmin(data.self.role) || p.role === 'member') && (c.visibility === 'private' || eligiblePublicScope(data, p, c.departmentId, c.teamId));
    const canRemove = (p: MemberProfile | undefined) => isAdmin(data.self.role) || p?.role === 'member';
    const active = c.status === 'active' && (!c.departmentId || data.departments.some(d => d.departmentId === c.departmentId && d.status === 'active')) && (!c.teamId || data.teams.some(t => t.teamId === c.teamId && activeTeam(data, t)));
    return <div className="space-y-4"><Panel title={c.name} detail={c.description ?? 'No description provided.'}><div className="flex flex-wrap items-center gap-2"><Status value={active ? 'active' : 'inactive'}/><Status value={c.visibility}/><span className="text-xs text-slate-500">{scopeName(data, c)}</span></div>
    <p className="text-sm text-slate-600">{c.isDefault ? 'General includes every active organization member. Membership and channel settings are protected.' : c.isJoined ? 'You are a participant in this channel.' : 'You can discover this public channel. Join to become a participant.'}</p>
    <div className="flex flex-wrap gap-2">{active && !c.isDefault && !c.isJoined && c.visibility === 'public' && <Button type="button" onClick={() => void mutate('Channel joined.', () => api.join(id))}>Join channel</Button>}{!c.isDefault && c.isJoined && <Button type="button" variant="outline" onClick={() => { if (window.confirm(`Leave ${c.name}?${c.visibility === 'private' ? ' You will lose access and must be invited again.' : ''}`))
        void mutate('Channel left.', () => api.leave(id)); }}>Leave channel</Button>}</div>
    <div className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-500">Messaging is awaiting the accepted O-04 contracts. This view manages real channel participation; it does not display or send demo messages.</div>
    {manage && <><NameForm initial={c} label="Save channel details" onSubmit={(name, description) => mutate('Channel updated.', () => api.updateChannel(id, { name, description: description || null }))}/><div className="border-t pt-3"><Button type="button" variant="destructive" onClick={() => { if (window.confirm(`Archive ${c.name}? Existing history is preserved and new participation is blocked.`))
        void mutate('Channel archived.', () => api.archiveChannel(id)); }}>Archive channel</Button></div></>}
    </Panel><Panel title="Channel participants" detail={members.isImplicit ? 'Implicit General membership — all active employees.' : 'Only currently authorized active participants are returned by the server.'}><AssignmentEditor title="Participants" ids={members.members} members={data.members} eligible={eligible} canRemove={canRemove} editable={manage && !members.isImplicit} onChange={(membershipId, add) => mutate(add ? 'Channel participant added.' : 'Channel participant removed.', () => api.channelAssign(id, membershipId, add))}/></Panel></div>;
}
export function Channels({ data, api, mutate, selected, onSelect, onAccessLost }: {
    data: WorkspaceData;
    api: WorkspaceApi;
    mutate: Mutate;
    selected: string;
    onSelect: (id: string) => void;
    onAccessLost: () => void;
}) {
    const [query, setQuery] = React.useState('');
    const [filter, setFilter] = React.useState('all');
    const [creating, setCreating] = React.useState(false);
    const canCreate = availableScopes(data, 'private').length > 0;
    const rows = data.channels.filter(c => (filter === 'all' || (filter === 'joined' ? c.isJoined : !c.isJoined)) && c.name.toLowerCase().includes(query.trim().toLowerCase()));
    const current = data.channels.find(c => c.channelId === selected);
    return <><PageTitle title="Channels" detail="Discover and manage the public and private channels you are authorized to see." action={canCreate ? <Button type="button" onClick={() => setCreating(v => !v)}>{creating ? 'Cancel' : 'Create channel'}</Button> : undefined}/>
    {creating && canCreate && <div className="mb-5"><CreateChannel data={data} api={api} mutate={mutate} onCreated={id => { onSelect(id); setCreating(false); }}/></div>}
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.2fr)]"><Panel title={`Visible channels (${data.channels.length})`}><input aria-label="Search visible channels" className="h-10 w-full rounded-lg border px-3 text-sm" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search channels…"/><select className={`${selectClass} w-full`} aria-label="Filter channels" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">All visible</option><option value="joined">Joined</option><option value="discover">Discover public</option></select>{rows.length === 0 ? <Empty>No matching channels.</Empty> : <ul className="space-y-2">{rows.map(c => <li key={c.channelId}><button type="button" aria-pressed={selected === c.channelId} onClick={() => onSelect(c.channelId)} className={`w-full rounded-xl border p-3 text-left hover:bg-blue-50 ${selected === c.channelId ? 'border-blue-300 bg-blue-50' : 'border-slate-200'}`}><div className="flex items-center gap-2 text-sm font-semibold">{c.visibility === 'private' ? <LockKeyhole className="h-4 w-4 shrink-0 text-blue-600"/> : <Hash className="h-4 w-4 shrink-0 text-blue-600"/>}<span className="min-w-0 break-words">{c.name}</span></div><p className="mt-1 text-xs text-slate-500">{scopeName(data, c)} · {c.isJoined ? 'Joined' : 'Discover'}</p></button></li>)}</ul>}</Panel>{current ? <ChannelDetail key={current.channelId} id={current.channelId} data={data} api={api} mutate={mutate} onAccessLost={onAccessLost}/> : <Empty>{selected ? 'This channel is no longer visible to you. Select another channel.' : 'Select a channel to see details and participants.'}</Empty>}</div></>;
}
