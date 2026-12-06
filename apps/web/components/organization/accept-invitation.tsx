'use client';
import * as React from 'react';
import { useAuth } from '@/lib/auth-provider';
import { WorkspaceApi, errorMessage } from '@/lib/workspace-api';
import { Button, Input, Panel, Failure, Loading } from './common';
/** Acceptance is global, not scoped to the currently selected workspace. No
 * token in query strings, localStorage, sessionStorage, logs or analytics. */
export function AcceptInvitation({ disabled, onBusyChange }: {
    disabled: boolean;
    onBusyChange: (value: boolean) => void;
}) {
    const { identity, runSessionRequest, refreshWorkspaces, switchWorkspace } = useAuth();
    const [token, setToken] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const pending = React.useRef(false);
    const [error, setError] = React.useState('');
    const [success, setSuccess] = React.useState('');
    const [reveal, setReveal] = React.useState(false);
    const mounted = React.useRef(false);
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const accept = async () => {
        if (!identity || disabled || pending.current || !token.trim())
            return;
        pending.current = true;
        setBusy(true);
        onBusyChange(true);
        setError('');
        setSuccess('');
        try {
            const api = new WorkspaceApi(runSessionRequest, identity.userId);
            const result = await api.accept({ token: token.trim() });
            if (!mounted.current)
                return;
            setToken('');
            setReveal(false);
            setSuccess('Invitation accepted. Opening your authorized workspace…');
            try {
                await refreshWorkspaces();
                await switchWorkspace(result.tenantId);
            }
            catch {
                if (mounted.current)
                    setSuccess('Invitation accepted. Refresh your workspace list or sign in again to enter it. Do not reuse the token.');
            }
        }
        catch (err) {
            if (mounted.current)
                setError(errorMessage(err));
        }
        finally {
            pending.current = false;
            if (mounted.current) {
                setBusy(false);
                onBusyChange(false);
            }
        }
    };
    return <Panel title="Accept an employee invitation" detail="Sign in using the invited, verified Keycloak email. Paste the one-time token shared by your organization administrator.">
    <p className="break-all text-sm text-slate-600">Signed in as {identity?.email ?? 'No email available'}{identity?.emailVerified === false ? ' (email not verified)' : ''}</p>
    {identity?.emailVerified === false && <p className="text-sm text-amber-700">Verify your email in Keycloak, then sign in again before accepting.</p>}
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); void accept(); }}><label className="block space-y-1 text-sm font-medium">Invitation token<Input type={reveal ? 'text' : 'password'} required value={token} onChange={e => setToken(e.target.value)} autoComplete="off" spellCheck={false} disabled={disabled || busy}/></label><div className="flex flex-wrap gap-2"><Button type="submit" disabled={disabled || busy || !token.trim() || identity?.emailVerified === false}>Accept invitation</Button><Button type="button" variant="outline" disabled={disabled || busy} onClick={() => setReveal(v => !v)}>{reveal ? 'Hide token' : 'Show token'}</Button></div></form>
    {busy && <Loading>Verifying invitation…</Loading>}{error && <Failure message={error}/>} {success && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{success}</p>}
  </Panel>;
}
