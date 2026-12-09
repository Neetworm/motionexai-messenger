'use client';
import * as React from 'react';
import { Button, Input, Label, Badge, Card, CardContent, CardHeader, CardTitle, CardDescription } from '@motionexai/ui';
import { ApiClientError, type MemberProfile } from '@motionexai/contracts';
import { RefreshCw, Loader2 } from 'lucide-react';
import { errorMessage } from '@/lib/workspace-api';
export { Button, Input, Label, Badge, Card, CardContent, CardHeader, CardTitle, CardDescription };
export const selectClass = 'h-10 min-w-0 max-w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';
export const areaClass = 'min-h-20 w-full rounded-lg border border-input bg-background p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
export type Mutate = (message: string, action: () => Promise<unknown>) => Promise<boolean>;
export function PageTitle({ title, detail, action }: {
    title: string;
    detail: string;
    action?: React.ReactNode;
}) {
    return <div className="premium-page-title mb-6 flex flex-wrap items-end justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.2em] text-blue-600">Workspace · Organization</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">{title}</h1><p className="mt-1 text-sm text-slate-500">{detail}</p></div>{action}</div>;
}
export function Panel({ title, detail, children }: {
    title: string;
    detail?: string;
    children: React.ReactNode;
}) {
    return <Card className="premium-panel rounded-2xl border-slate-200/80 shadow-sm"><CardHeader><CardTitle className="text-base">{title}</CardTitle>{detail && <CardDescription>{detail}</CardDescription>}</CardHeader><CardContent className="space-y-4">{children}</CardContent></Card>;
}
export function Empty({ children }: {
    children: React.ReactNode;
}) { return <div className="premium-empty rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center text-sm text-slate-500">{children}</div>; }
export function Loading({ children = 'Loading…' }: {
    children?: React.ReactNode;
}) { return <p role="status" className="premium-loading flex items-center gap-2 rounded-xl bg-blue-50 p-4 text-sm text-blue-700"><Loader2 className="h-4 w-4 animate-spin"/>{children}</p>; }
export function Failure({ message, retry }: {
    message: string;
    retry?: () => void;
}) { return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><span className="break-words">{message}</span>{retry && <Button type="button" variant="outline" size="sm" onClick={retry}><RefreshCw className="h-4 w-4"/> Retry</Button>}</div>; }
export function Status({ value }: {
    value: string;
}) { return <Badge variant={value === 'active' || value === 'accepted' ? 'success' : 'secondary'} className="capitalize">{value}</Badge>; }
export function NameForm({ initial, label, extra, onSubmit }: {
    initial?: {
        name: string;
        description: string | null;
    };
    label: string;
    extra?: React.ReactNode;
    onSubmit: (name: string, description: string) => Promise<boolean>;
}) {
    const [name, setName] = React.useState(initial?.name ?? '');
    const [description, setDescription] = React.useState(initial?.description ?? '');
    return <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (!name.trim())
        return; if (await onSubmit(name.trim(), description.trim()) && !initial) {
        setName('');
        setDescription('');
    } }}>
    {extra}<label className="block space-y-1 text-sm font-medium">Name<Input required maxLength={200} value={name} onChange={e => setName(e.target.value)}/></label>
    <label className="block space-y-1 text-sm font-medium">Description <span className="font-normal text-slate-400">(optional)</span><textarea className={areaClass} maxLength={500} value={description} onChange={e => setDescription(e.target.value)}/></label>
    <Button type="submit" disabled={!name.trim()}>{label}</Button>
  </form>;
}
export function AssignmentEditor({ title, ids, members, eligible, canRemove, onChange, editable = true }: {
    title: string;
    ids: readonly string[];
    members: readonly MemberProfile[];
    eligible: (p: MemberProfile) => boolean;
    canRemove: (p: MemberProfile | undefined) => boolean;
    onChange: (id: string, add: boolean) => Promise<boolean>;
    editable?: boolean;
}) {
    const [picked, setPicked] = React.useState('');
    const options = members.filter(p => p.status === 'active' && !ids.includes(p.membershipId) && eligible(p));
    const selected = options.some(p => p.membershipId === picked) ? picked : '';
    return <div className="space-y-3"><h3 className="text-sm font-semibold">{title} <span className="font-normal text-slate-500">({ids.length})</span></h3>
    {ids.length === 0 ? <Empty>No assignments yet.</Empty> : <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">{ids.map(id => { const p = members.find(m => m.membershipId === id); return <li key={id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><div className="min-w-0"><p className="break-words font-medium">{p?.displayName ?? 'Unavailable membership'}</p><p className="text-xs text-slate-500">{p ? `${p.role} · ${p.status}` : id}</p></div>{editable && canRemove(p) && <Button type="button" size="sm" variant="outline" onClick={() => { if (window.confirm(`Remove ${p?.displayName ?? 'this membership'} from ${title.toLowerCase()}?`))
        void onChange(id, false); }}>Remove</Button>}</li>; })}</ul>}
    {editable && <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); if (selected && await onChange(selected, true))
        setPicked(''); }}><label className="min-w-0 flex-1 text-sm font-medium">Add {title.toLowerCase()}<select className={`${selectClass} mt-1 w-full`} value={selected} onChange={e => setPicked(e.target.value)}><option value="">{options.length ? 'Select employee' : 'No eligible unassigned employees'}</option>{options.map(p => <option key={p.membershipId} value={p.membershipId}>{p.displayName} · {p.email ?? p.role}</option>)}</select></label><Button type="submit" disabled={!selected}>Add</Button></form>}
  </div>;
}
/** Local read state tied to a mounted component. Late completions cannot commit. */
export function useRead<T>(load: (signal: AbortSignal) => Promise<T>, onAccessLost?: () => void) {
    const [attempt, setAttempt] = React.useState(0);
    const [state, setState] = React.useState<{
        data: T | null;
        error: string | null;
    }>({ data: null, error: null });
    React.useEffect(() => { const controller = new AbortController(); setState({ data: null, error: null }); void load(controller.signal).then(data => { if (!controller.signal.aborted)
        setState({ data, error: null }); }, err => { if (!controller.signal.aborted) {
        setState({ data: null, error: errorMessage(err) });
        if (err instanceof ApiClientError && [401, 403, 404].includes(err.status))
            onAccessLost?.();
    } }); return () => controller.abort(); }, [load, attempt, onAccessLost]);
    return { ...state, retry: () => { setState({ data: null, error: null }); setAttempt(v => v + 1); } };
}
