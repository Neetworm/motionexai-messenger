'use client';
import * as React from 'react';
import { Users, Building2, Network, Hash, Sparkles, ArrowRight } from 'lucide-react';
import type { WorkspaceSummary } from '@motionexai/contracts';
import { type WorkspaceData, activeTeam } from '@/lib/workspace-data';
import type { WorkspaceApi } from '@/lib/workspace-api';
import { PageTitle, Panel, Empty, Loading, Failure, Button, Input, selectClass, useRead } from './common';
export type OrgPage = 'home' | 'directory' | 'departments' | 'teams' | 'channels' | 'invitations' | 'audit' | 'messages' | 'meetings' | 'notifications' | 'desktop' | 'settings';
export function Dashboard({ data, workspace, navigate, onChannel }: {
    data: WorkspaceData;
    workspace: WorkspaceSummary;
    navigate: (page: OrgPage) => void;
    onChannel: (id: string) => void;
}) {
    const metrics = [{ label: 'Active members', value: data.members.filter(p => p.status === 'active').length, icon: Users, page: 'directory' }, { label: 'Active departments', value: data.departments.filter(d => d.status === 'active').length, icon: Building2, page: 'departments' }, { label: 'Active teams', value: data.teams.filter(t => activeTeam(data, t)).length, icon: Network, page: 'teams' }, { label: 'Visible channels', value: data.channels.length, icon: Hash, page: 'channels' }] as const;
    return <><section className="relative overflow-hidden rounded-[28px] bg-gradient-to-br from-[#123c91] via-[#245bd1] to-[#6478ec] p-7 text-white shadow-xl shadow-blue-200/60 sm:p-10"><div className="absolute -right-16 -top-24 h-72 w-72 rounded-full border border-white/10 bg-white/5"/><div className="relative max-w-2xl"><span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[.16em]"><Sparkles className="h-3.5 w-3.5"/> One workspace. Better teamwork.</span><h1 className="mt-5 break-words text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">Welcome, {data.self.displayName}.</h1><p className="mt-2 break-words text-lg text-blue-100">{workspace.name}</p><p className="mt-3 text-sm text-blue-100">{workspace.slug} · {data.self.role} · Active membership</p><div className="mt-6 flex flex-wrap gap-3"><button type="button" onClick={() => navigate('channels')} className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-xs font-semibold text-blue-700"><Hash className="h-4 w-4"/> Explore channels <ArrowRight className="h-3.5 w-3.5"/></button><button type="button" onClick={() => navigate('directory')} className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-3 text-xs font-semibold text-white"><Users className="h-4 w-4"/> Employee directory</button></div></div></section>
    <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{metrics.map(m => <button type="button" key={m.page} onClick={() => navigate(m.page)} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-blue-300"><div className="flex items-center justify-between gap-2 text-xs text-slate-500">{m.label}<m.icon className="h-4 w-4 text-blue-600"/></div><p className="mt-3 text-3xl font-semibold">{m.value}</p><p className="mt-1 text-xs text-slate-400">Open details</p></button>)}</div>
    <div className="mt-6 grid gap-5 lg:grid-cols-2"><Panel title="Your joined channels" detail="Only authorized channels are shown.">{data.channels.filter(c => c.isJoined).length === 0 ? <Empty>No joined channels.</Empty> : <ul className="space-y-2">{data.channels.filter(c => c.isJoined).map(c => <li key={c.channelId}><button type="button" onClick={() => onChannel(c.channelId)} className="flex w-full items-center gap-3 rounded-xl border p-3 text-left hover:bg-blue-50"><Hash className="h-4 w-4 shrink-0 text-blue-600"/><span className="min-w-0 flex-1 break-words text-sm font-medium">{c.name}</span><span className="text-xs text-slate-500">{c.visibility}</span></button></li>)}</ul>}</Panel><Panel title="Organization overview" detail="Live directory and organizational records from the selected workspace."><dl className="space-y-3 text-sm"><div className="flex justify-between gap-2"><dt>Total membership records</dt><dd className="font-semibold">{data.members.length}</dd></div><div className="flex justify-between gap-2"><dt>Inactive membership records</dt><dd className="font-semibold">{data.members.filter(p => p.status !== 'active').length}</dd></div><div className="flex justify-between gap-2"><dt>Archived departments</dt><dd className="font-semibold">{data.departments.filter(d => d.status === 'archived').length}</dd></div><div className="flex justify-between gap-2"><dt>Joined visible channels</dt><dd className="font-semibold">{data.channels.filter(c => c.isJoined).length}</dd></div></dl><p className="rounded-lg bg-blue-50 p-3 text-xs text-blue-800">Messaging, presence and notifications are not represented as live metrics until their backend contracts are integrated.</p></Panel></div></>;
}
export function Audit({ data, api, onAccessLost }: {
    data: WorkspaceData;
    api: WorkspaceApi;
    onAccessLost: () => void;
}) {
    const [limit, setLimit] = React.useState(100);
    const [query, setQuery] = React.useState('');
    const load = React.useCallback(async (signal: AbortSignal) => { const events = await api.audit(limit, signal); if (events.some(e => e.tenantId !== data.self.tenantId))
        throw new Error('Audit workspace response mismatch.'); return events; }, [api, limit, data.self.tenantId]);
    // Key the results by limit so an old query is not rendered as a new query.
    return <><PageTitle title="Organization audit" detail="Server-persisted administrative events. Restricted to owner and admin."/><AuditResults key={limit} data={data} load={load} limit={limit} setLimit={setLimit} query={query} setQuery={setQuery} onAccessLost={onAccessLost}/></>;
}
function AuditResults({ data, load, limit, setLimit, query, setQuery, onAccessLost }: {
    data: WorkspaceData;
    load: (signal: AbortSignal) => ReturnType<WorkspaceApi['audit']>;
    limit: number;
    setLimit: (v: number) => void;
    query: string;
    setQuery: (s: string) => void;
    onAccessLost: () => void;
}) {
    const read = useRead(load, onAccessLost);
    const events = read.data?.filter(e => `${e.action} ${e.actorUserId} ${e.targetId} ${data.members.find(p => p.userId === e.actorUserId)?.displayName ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
    return <Panel title="Audit events" detail={`Latest up to ${limit} events. Search filters only the returned records.`}><div className="flex flex-wrap gap-2"><Input aria-label="Filter audit events" className="min-w-0 flex-1" value={query} onChange={e => setQuery(e.target.value)} placeholder="Filter by action, actor or target…"/><select aria-label="Audit limit" className={selectClass} value={limit} onChange={e => setLimit(Number(e.target.value))}>{[25, 50, 100, 200].map(n => <option key={n} value={n}>{n} events</option>)}</select><Button type="button" variant="outline" onClick={read.retry}>Refresh events</Button></div>{read.error ? <Failure message={read.error} retry={read.retry}/> : !events ? <Loading /> : events.length === 0 ? <Empty>No matching audit events.</Empty> : <ul className="divide-y divide-slate-100">{events.map(e => <li key={e.id} className="py-4"><div className="flex flex-wrap justify-between gap-2"><p className="break-all font-mono text-sm font-semibold text-blue-800">{e.action}</p><time className="text-xs text-slate-500" dateTime={new Date(e.createdAt).toISOString()}>{new Date(e.createdAt).toLocaleString()}</time></div><p className="mt-2 break-all text-sm">Actor: {data.members.find(p => p.userId === e.actorUserId)?.displayName ?? e.actorUserId}</p><p className="mt-1 break-all text-xs text-slate-500">Target: {e.targetId}</p>{Object.keys(e.metadata).length > 0 && <details className="mt-2 text-xs"><summary className="cursor-pointer text-blue-700">Event metadata</summary><dl className="mt-2 space-y-1 rounded-lg bg-slate-50 p-3">{Object.entries(e.metadata).map(([k, v]) => <div key={k} className="flex flex-wrap gap-2 break-all"><dt className="font-semibold">{k}:</dt><dd>{v}</dd></div>)}</dl></details>}</li>)}</ul>}</Panel>;
}
