'use client';
import * as React from 'react';
import { canChangeRole, canSuspend, canReactivate, canManageInvitationRole, ROLE_ORDER, parseRole, type Role, type MemberProfile, type CreateInvitationResponse } from '@motionexai/contracts';
import { Avatar, getInitials } from '@motionexai/ui';
import { type WorkspaceApi } from '@/lib/workspace-api';
import { isAdmin, type WorkspaceData } from '@/lib/workspace-data';
import { Button, Input, Badge, Empty, Panel, PageTitle, Status, Loading, Failure, selectClass, useRead, type Mutate } from './common';
function MemberActions({ person, role, api, mutate }: {
    person: MemberProfile;
    role: Role;
    api: WorkspaceApi;
    mutate: Mutate;
}) {
    const [picked, setPicked] = React.useState<Role>(person.role);
    const choices = ROLE_ORDER.filter(r => canChangeRole(role, person.role, r));
    const canEdit = person.status === 'active' && choices.length > 0;
    return <div className="flex flex-wrap items-center gap-2">
    {canEdit && <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); if (choices.includes(picked) && picked !== person.role && window.confirm(`Change ${person.displayName}'s role to ${picked}?`))
        void mutate('Role updated.', () => api.role(person.membershipId, { role: picked })); }}><select aria-label={`Role for ${person.displayName}`} className={selectClass} value={picked} onChange={e => { const r = parseRole(e.target.value); if (r)
        setPicked(r); }}>{choices.map(r => <option key={r} value={r}>{r}</option>)}</select><Button type="submit" size="sm" variant="outline" disabled={picked === person.role}>Save role</Button></form>}
    {person.status === 'active' && canSuspend(role, person.role) && <Button type="button" size="sm" variant="destructive" onClick={() => { if (window.confirm(`Suspend ${person.displayName}? They will lose access to this workspace.`))
        void mutate('Employee suspended.', () => api.suspend(person.membershipId)); }}>Suspend</Button>}
    {person.status === 'suspended' && canReactivate(role, person.role) && <Button type="button" size="sm" variant="outline" onClick={() => { if (window.confirm(`Reactivate ${person.displayName}? They will need to sign in again.`))
        void mutate('Employee reactivated.', () => api.reactivate(person.membershipId)); }}>Reactivate</Button>}
    {person.status !== 'revoked' && canSuspend(role, person.role) && <Button type="button" size="sm" variant="destructive" onClick={() => { if (window.confirm(`Permanently revoke ${person.displayName}'s membership in this workspace? Their workspace-bound sessions will be ended. This action cannot be reversed; an existing membership cannot be replaced by an invitation.`))
        void mutate('Workspace access revoked.', () => api.revoke(person.membershipId)); }}>Revoke access</Button>}
  </div>;
}
export function Directory({ data, api, mutate, onInvitations }: {
    data: WorkspaceData;
    api: WorkspaceApi;
    mutate: Mutate;
    onInvitations: () => void;
}) {
    const [query, setQuery] = React.useState('');
    const [status, setStatus] = React.useState('all');
    const rows = data.members.filter(p => (status === 'all' || p.status === status) && `${p.displayName} ${p.email ?? ''} ${p.role}`.toLowerCase().includes(query.trim().toLowerCase()));
    return <><PageTitle title="Employee directory" detail="Find colleagues and manage authorized organization memberships." action={isAdmin(data.self.role) ? <Button type="button" onClick={onInvitations}>Manage invitations</Button> : undefined}/>
    <Panel title={`${data.members.length} organization memberships`} detail="Membership status is not online presence."><div className="flex flex-wrap gap-2"><Input className="min-w-0 flex-1" aria-label="Search employees" placeholder="Search name, email or role…" value={query} onChange={e => setQuery(e.target.value)}/><select aria-label="Filter by membership status" className={selectClass} value={status} onChange={e => setStatus(e.target.value)}><option value="all">All statuses</option>{Array.from(new Set(data.members.map(p => p.status))).map(s => <option key={s}>{s}</option>)}</select></div>
      {rows.length === 0 ? <Empty>No matching employees.</Empty> : <ul className="divide-y divide-slate-100">{rows.map(p => <li key={p.membershipId} className="flex flex-wrap items-center justify-between gap-3 py-4"><div className="flex min-w-0 items-center gap-3"><Avatar className="h-10 w-10 shrink-0">{getInitials(p.displayName)}</Avatar><div className="min-w-0"><p className="break-words text-sm font-semibold">{p.displayName}{p.userId === data.self.userId ? ' (you)' : ''}</p><p className="break-all text-xs text-slate-500">{p.email ?? 'Email unavailable'}</p><div className="mt-1 flex gap-1"><Badge variant="outline">{p.role}</Badge><Status value={p.status}/></div></div></div>{p.userId !== data.self.userId && <MemberActions key={`${p.membershipId}:${p.role}:${p.status}`} person={p} role={data.self.role} api={api} mutate={mutate}/>}</li>)}</ul>}
    </Panel></>;
}
export function InvitationToken({ invitation, onDismiss }: {
    invitation: CreateInvitationResponse;
    onDismiss: () => void;
}) {
    const [copied, setCopied] = React.useState(false);
    const [show, setShow] = React.useState(false);
    return <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900"><p className="font-semibold">Invitation created for {invitation.targetEmail}</p><p className="mt-1">Share this one-time token privately with the intended employee. It cannot be retrieved again. Expires {new Date(invitation.expiresAt).toLocaleString()}.</p><div className="mt-3 flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={() => setShow(v => !v)}>{show ? 'Hide token' : 'Reveal token'}</Button><Button type="button" size="sm" onClick={async () => { try {
        await navigator.clipboard.writeText(invitation.invitationToken);
        setCopied(true);
    }
    catch {
        setShow(true);
        setCopied(false);
    } }}>{copied ? 'Copied' : 'Copy token'}</Button><Button type="button" size="sm" variant="ghost" onClick={onDismiss}>Dismiss</Button></div>{show && <Input aria-label="One-time invitation token" className="mt-3 font-mono" readOnly value={invitation.invitationToken} onFocus={e => e.target.select()} autoComplete="off" spellCheck={false}/>}</div>;
}
export function Invitations({ data, api, mutate, onCreated, onAccessLost }: {
    data: WorkspaceData;
    api: WorkspaceApi;
    mutate: Mutate;
    onCreated: (value: CreateInvitationResponse) => void;
    onAccessLost: () => void;
}) {
    const [email, setEmail] = React.useState('');
    const [role, setRole] = React.useState<Role>('member');
    const load = React.useCallback(async (signal: AbortSignal) => { const invitations = await api.invitations(signal); if (invitations.some(i => i.tenantId !== data.self.tenantId))
        throw new Error('Invitation workspace response mismatch.'); return invitations; }, [api, data.self.tenantId]);
    const read = useRead(load, onAccessLost);
    const allowed = ROLE_ORDER.filter(r => canManageInvitationRole(data.self.role, r));
    return <><PageTitle title="Employee invitations" detail="Invite verified employee identities and revoke pending invitations."/><Panel title="Invite an employee" detail="Invitation delivery is manual in the current pilot. The server returns a one-time token."><form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (!allowed.includes(role))
        return; if (await mutate('Invitation created.', async () => onCreated(await api.invite({ email: email.trim(), role }))))
        setEmail(''); }}><label className="block space-y-1 text-sm font-medium">Employee email<Input type="email" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} placeholder="employee@company.com" autoComplete="off"/></label><label className="block space-y-1 text-sm font-medium">Organization role<select className={`${selectClass} block w-full`} value={role} onChange={e => { const r = parseRole(e.target.value); if (r)
        setRole(r); }}>{allowed.map(r => <option key={r}>{r}</option>)}</select></label><Button type="submit" disabled={!email.trim() || !allowed.includes(role)}>Create invitation</Button></form></Panel><div className="mt-5"><Panel title="Invitation history">{read.error ? <Failure message={read.error} retry={read.retry}/> : !read.data ? <Loading /> : read.data.length === 0 ? <Empty>No invitations yet.</Empty> : <ul className="divide-y divide-slate-100">{read.data.map(i => <li key={i.invitationId} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="break-all text-sm font-semibold">{i.targetEmail}</p><p className="mt-1 text-xs text-slate-500">{i.role} · Expires {new Date(i.expiresAt).toLocaleString()}</p></div><div className="flex flex-wrap items-center gap-2"><Status value={i.status}/>{i.status === 'pending' && i.expiresAt > Date.now() && canManageInvitationRole(data.self.role, i.role) && <Button type="button" variant="destructive" size="sm" onClick={() => { if (window.confirm(`Revoke invitation for ${i.targetEmail}?`))
        void mutate('Invitation revoked.', () => api.revokeInvitation(i.invitationId)); }}>Revoke</Button>}</div></li>)}</ul>}</Panel></div></>;
}
