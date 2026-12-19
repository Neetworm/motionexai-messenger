'use client';
import * as React from 'react';
import { Home, Users, Building2, Network, Hash, LockKeyhole, MailPlus, ShieldCheck, MessageSquare, Bell, Video, Monitor, Settings, Sparkles, ChevronDown, Menu, X, LogOut, RefreshCw, ArrowLeft, Files, Search, Megaphone, ClipboardList, Sheet } from 'lucide-react';
import { Avatar, getInitials } from '@motionexai/ui';
import { ApiClientError, canManageInvitationRole, type CreateInvitationResponse } from '@motionexai/contracts';
import { useAuth } from '@/lib/auth-provider';
import { WorkspaceApi, errorMessage } from '@/lib/workspace-api';
import { loadWorkspace, isAdmin, type WorkspaceData } from '@/lib/workspace-data';
import { Button, PageTitle, Panel, Empty, Loading, Failure, type Mutate } from '@/components/organization/common';
import { Dashboard, Audit, type OrgPage } from '@/components/organization/dashboard';
import { Directory, Invitations, InvitationToken } from '@/components/organization/people';
import { Structure } from '@/components/organization/structure';
import { Channels } from '@/components/organization/channels';
import { MessagingWorkspace } from '@/components/messaging';
import { MeetingsWorkspace, IncomingCalls } from '@/components/meetings';
import { NotificationsWorkspace } from '@/components/notifications/notifications-workspace';
import { AnnouncementsWorkspace } from '@/components/announcements/announcements-workspace';
import { TasksWorkspace } from '@/components/tasks/tasks-workspace';
import { SpreadsheetsWorkspace } from '@/components/spreadsheets';
import { PreviewWorkspace, isPreviewPage, type PreviewPage } from '@/components/previews';
import { mergeShellHistoryState, restoreShellNavigation, shellPageHref, type SelectedShellResource } from '@/lib/shell-navigation';
import { useSpreadsheetClient } from '@/lib/spreadsheets-api';
type ShellPage = OrgPage | PreviewPage | 'announcements' | 'tasks' | 'spreadsheets';
const mainNav = [{ id: 'home', label: 'Home', icon: Home }, { id: 'messages', label: 'Messages', icon: MessageSquare }, { id: 'meetings', label: 'Meetings', icon: Video }, { id: 'announcements', label: 'Announcements', icon: Megaphone }, { id: 'tasks', label: 'Tasks', icon: ClipboardList }, { id: 'spreadsheets', label: 'Spreadsheets', icon: Sheet }, { id: 'files', label: 'Files', icon: Files }, { id: 'notifications', label: 'Notifications', icon: Bell }, { id: 'search', label: 'Global search', icon: Search }, { id: 'directory', label: 'Directory', icon: Users }, { id: 'departments', label: 'Departments', icon: Building2 }, { id: 'teams', label: 'Teams', icon: Network }, { id: 'channels', label: 'Channels', icon: Hash }, { id: 'invitations', label: 'Invitations', icon: MailPlus }, { id: 'audit', label: 'Audit events', icon: ShieldCheck }] as const;
const laterNav = [{ id: 'desktop', label: 'Desktop app', icon: Monitor }, { id: 'settings', label: 'Settings', icon: Settings }] as const;
/** This shell is keyed by verified user + workspace in app/page.tsx. No tenant
 * data is placed in browser storage, including selected channels or invitations. */
export function AppShell() {
    const auth = useAuth();
    const spreadsheetClient = useSpreadsheetClient();
    const userId = auth.identity!.userId;
    const workspace = auth.activeWorkspace!;
    const tenantId = workspace.tenantId;
    const api = React.useMemo(() => new WorkspaceApi(auth.runSessionRequest, userId, tenantId), [auth.runSessionRequest, userId, tenantId]);
    const [page, setPage] = React.useState<ShellPage>('home');
    const pageRef = React.useRef<ShellPage>(page);
    pageRef.current = page;
    const spreadsheetDirty = React.useRef(false);
    const restoreCancelledPop = React.useRef(false);
    const [spreadsheetOpenRequest, setSpreadsheetOpenRequest] = React.useState<{ spreadsheetId: string; requestId: number }>();
    const spreadsheetRequestId = React.useRef(0);
    const onSpreadsheetDirtyChange = React.useCallback((dirty: boolean) => { spreadsheetDirty.current = dirty; }, []);
    const [backStack, setBackStack] = React.useState<ShellPage[]>([]);
    const [mobile, setMobile] = React.useState(false);
    const mobileMenuButton = React.useRef<HTMLButtonElement>(null);
    const mobileCloseButton = React.useRef<HTMLButtonElement>(null);
    const mobileNavigation = React.useRef<HTMLElement>(null);
    const restoreMobileMenuFocus = React.useRef(false);
    const closeMobileNavigation = React.useCallback(() => {
        if (mobile) {
            restoreMobileMenuFocus.current = true;
            setMobile(false);
        }
    }, [mobile]);
    React.useEffect(() => {
        if (!mobile) {
            if (restoreMobileMenuFocus.current) {
                restoreMobileMenuFocus.current = false;
                mobileMenuButton.current?.focus();
            }
            return;
        }
        restoreMobileMenuFocus.current = false;
        mobileCloseButton.current?.focus();
        const onMobileNavigationKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                closeMobileNavigation();
                return;
            }
            if (event.key !== 'Tab')
                return;
            const focusable = Array.from(mobileNavigation.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), [tabindex]:not([tabindex="-1"])') ?? []).filter(element => element.getClientRects().length > 0);
            if (!focusable.length)
                return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement;
            if (event.shiftKey && (active === first || !mobileNavigation.current?.contains(active))) {
                event.preventDefault();
                last.focus();
            }
            else if (!event.shiftKey && (active === last || !mobileNavigation.current?.contains(active))) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', onMobileNavigationKeyDown);
        return () => document.removeEventListener('keydown', onMobileNavigationKeyDown);
    }, [mobile, closeMobileNavigation]);
    const [selectedChannel, setSelectedChannel] = React.useState('');
    const [selectedConversation, setSelectedConversation] = React.useState('');
    const [selectedAnnouncement, setSelectedAnnouncement] = React.useState('');
    const [selectedTask, setSelectedTask] = React.useState('');
    const [selectedMeeting, setSelectedMeeting] = React.useState('');
    const [messageMembership, setMessageMembership] = React.useState('');
    const [department, setDepartment] = React.useState('');
    const [team, setTeam] = React.useState('');
    const [data, setData] = React.useState<WorkspaceData | null>(null);
    const [readError, setReadError] = React.useState('');
    const [revision, setRevision] = React.useState(0);
    const [busy, setBusy] = React.useState(false);
    const busyRef = React.useRef(false);
    const [notice, setNotice] = React.useState('');
    const [mutationError, setMutationError] = React.useState('');
    const [invitation, setInvitation] = React.useState<CreateInvitationResponse | null>(null);
    const mounted = React.useRef(false);
    const loadController = React.useRef<AbortController | null>(null);
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    React.useEffect(() => {
        const { page: restoredPage, backStack: restoredStack, selectedResource } = restoreShellNavigation(window.history.state, new URL(window.location.href).searchParams.get('page'), tenantId);
        const writeState = (nextPage: ShellPage, nextStack: ShellPage[], resource: SelectedShellResource | null) => {
            window.history.replaceState(mergeShellHistoryState(window.history.state, tenantId, nextPage, nextStack, resource), '', shellPageHref(window.location.href, nextPage));
        };
        setPage(restoredPage);
        pageRef.current = restoredPage;
        setBackStack(restoredStack);
        setSelectedChannel(selectedResource?.type === 'channel' ? selectedResource.id : '');
        setSelectedConversation(selectedResource?.type === 'conversation' ? selectedResource.id : '');
        setSelectedAnnouncement(selectedResource?.type === 'announcement' ? selectedResource.id : '');
        setSelectedTask(selectedResource?.type === 'task' ? selectedResource.id : '');
        writeState(restoredPage, restoredStack, selectedResource);
        const onPopState = (event: PopStateEvent) => {
            if (restoreCancelledPop.current) { restoreCancelledPop.current = false; return; }
            if (pageRef.current === 'spreadsheets' && spreadsheetDirty.current && !window.confirm('Leave this spreadsheet with unsaved edits?')) {
                restoreCancelledPop.current = true;
                window.history.go(1);
                return;
            }
            spreadsheetDirty.current = false;
            const restored = restoreShellNavigation(event.state, new URL(window.location.href).searchParams.get('page'), tenantId);
            pageRef.current = restored.page;
            setPage(restored.page);
            setBackStack(restored.backStack);
            setSelectedChannel(restored.selectedResource?.type === 'channel' ? restored.selectedResource.id : '');
            setSelectedConversation(restored.selectedResource?.type === 'conversation' ? restored.selectedResource.id : '');
            setSelectedAnnouncement(restored.selectedResource?.type === 'announcement' ? restored.selectedResource.id : '');
            setSelectedTask(restored.selectedResource?.type === 'task' ? restored.selectedResource.id : '');
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, [tenantId]);
    React.useEffect(() => {
        const controller = new AbortController();
        loadController.current = controller;
        setData(null);
        setReadError('');
        void loadWorkspace(api, tenantId, userId, controller.signal).then(result => {
            if (controller.signal.aborted)
                return;
            setData(result);
            if (!isAdmin(result.self.role))
                setInvitation(null);
            else
                setInvitation(i => i && i.tenantId === tenantId && canManageInvitationRole(result.self.role, i.role) ? i : null);
        }, err => { if (!controller.signal.aborted) {
            setData(null);
            if (err instanceof ApiClientError && [401, 403, 404].includes(err.status))
                setInvitation(null);
            setReadError(errorMessage(err));
        } });
        return () => controller.abort();
    }, [api, tenantId, userId, revision, workspace.role]);
    const refresh = React.useCallback(() => { loadController.current?.abort(); setData(null); setReadError(''); setRevision(v => v + 1); }, []);
    // A denied detail read invalidates the previously authorized snapshot. Do not
    // keep displaying stale private-channel metadata or privileged audit data.
    const clearSelectedResource = React.useCallback(() => {
        const current = restoreShellNavigation(window.history.state, new URL(window.location.href).searchParams.get('page'), tenantId);
        window.history.replaceState(mergeShellHistoryState(window.history.state, tenantId, current.page, current.backStack, null), '', window.location.href);
        setSelectedChannel(''); setSelectedConversation(''); setSelectedAnnouncement(''); setSelectedTask('');
    }, [tenantId]);
    const onConversationSelection = React.useCallback((id: string | null) => {
        setSelectedConversation(id ?? '');
        if (id) setMessageMembership('');
        const current = restoreShellNavigation(window.history.state, new URL(window.location.href).searchParams.get('page'), tenantId);
        if (current.page === 'messages') window.history.replaceState(mergeShellHistoryState(window.history.state, tenantId, current.page, current.backStack, id ? { type: 'conversation', id } : null), '', window.location.href);
    }, [tenantId]);
    const onChannelSelection = (id: string) => {
        setSelectedChannel(id);
        const current = restoreShellNavigation(window.history.state, new URL(window.location.href).searchParams.get('page'), tenantId);
        if (current.page === 'channels') window.history.replaceState(mergeShellHistoryState(window.history.state, tenantId, current.page, current.backStack, id ? { type: 'channel', id } : null), '', window.location.href);
    };
    React.useEffect(() => {
        if (selectedChannel && data && !data.channels.some(channel => channel.channelId === selectedChannel)) {
            clearSelectedResource();
        }
    }, [selectedChannel, data, clearSelectedResource]);
    const channelAccessLost = React.useCallback(() => { clearSelectedResource(); setMutationError('Channel access changed. Workspace data is being refreshed.'); refresh(); }, [clearSelectedResource, refresh]);
    const adminAccessLost = React.useCallback(() => { setPage('home'); setBackStack([]); window.history.replaceState(mergeShellHistoryState(window.history.state, tenantId, 'home', [], null), '', shellPageHref(window.location.href, 'home')); setInvitation(null); setMutationError('Administration access changed. Workspace data is being refreshed.'); refresh(); }, [refresh, tenantId]);
    const mutate: Mutate = React.useCallback(async (message, action) => {
        if (busyRef.current)
            return false;
        busyRef.current = true;
        setBusy(true);
        setNotice('');
        setMutationError('');
        try {
            await action();
            if (mounted.current) {
                setNotice(message);
                refresh();
            }
            return true;
        }
        catch (err) {
            if (mounted.current) {
                setMutationError(errorMessage(err));
                if (err instanceof ApiClientError && [0, 401, 403, 404].includes(err.status))
                    refresh();
            }
            return false;
        }
        finally {
            busyRef.current = false;
            if (mounted.current)
                setBusy(false);
        }
    }, [refresh]);
    const navigate = (next: ShellPage, resource: SelectedShellResource | null = null): boolean => {
        if (busyRef.current) return false;
        if (next !== page && page === 'spreadsheets' && spreadsheetDirty.current) {
            if (!window.confirm('Leave this spreadsheet with unsaved edits?')) return false;
            spreadsheetDirty.current = false;
        }
        if (next === 'spreadsheets' && next !== page) spreadsheetDirty.current = false;
        if (next === page && resource) {
            window.history.replaceState(mergeShellHistoryState(window.history.state, tenantId, next, backStack, resource), '', shellPageHref(window.location.href, next));
            setSelectedChannel(resource.type === 'channel' ? resource.id : ''); setSelectedConversation(resource.type === 'conversation' ? resource.id : '');
            setSelectedAnnouncement(resource.type === 'announcement' ? resource.id : ''); setSelectedTask(resource.type === 'task' ? resource.id : '');
        } else if (next === page) {
            window.history.replaceState(mergeShellHistoryState(window.history.state, tenantId, next, backStack, null), '', shellPageHref(window.location.href, next));
            setSelectedChannel(''); setSelectedConversation(''); setSelectedAnnouncement(''); setSelectedTask('');
        } else {
            const nextStack = [...backStack.slice(-19), page];
            window.history.pushState(mergeShellHistoryState(window.history.state, tenantId, next, nextStack, resource), '', shellPageHref(window.location.href, next));
            pageRef.current = next;
            setBackStack(nextStack);
            setPage(next);
            setSelectedChannel(resource?.type === 'channel' ? resource.id : '');
            setSelectedConversation(resource?.type === 'conversation' ? resource.id : '');
            setSelectedAnnouncement(resource?.type === 'announcement' ? resource.id : '');
            setSelectedTask(resource?.type === 'task' ? resource.id : '');
            setNotice('');
            setMutationError('');
            setInvitation(null);
        }
        closeMobileNavigation();
        return true;
    };
    const openChannel = (id: string) => { if (busyRef.current)
        return; navigate('channels', { type: 'channel', id }); };
    const openConversation = (id: string) => { if (!busyRef.current) navigate('messages', { type: 'conversation', id }); };
    const openEmployee = (membershipId: string) => { if (!busyRef.current) { setMessageMembership(membershipId); navigate('messages'); if (page === 'messages') setSelectedConversation(''); } };
    const openStructure = (target: 'departments' | 'teams', id: string) => { if (!busyRef.current) { if (target === 'departments') setDepartment(id); else setTeam(id); navigate(target); } };
    const back = () => { if (busyRef.current || backStack.length === 0) return; if (page === 'spreadsheets' && spreadsheetDirty.current) { if (!window.confirm('Leave this spreadsheet with unsaved edits?')) return; spreadsheetDirty.current = false; } if (backStack.at(-1) !== 'messages') setMessageMembership(''); window.history.back(); setInvitation(null); setNotice(''); setMutationError(''); };
    const switchWorkspace = () => { if (pageRef.current === 'spreadsheets' && spreadsheetDirty.current && !window.confirm('Switch workspaces with unsaved spreadsheet edits?')) return; spreadsheetDirty.current = false; auth.openWorkspacePicker(); };
    const consumeSpreadsheetRequest = React.useCallback((requestId: number) => setSpreadsheetOpenRequest(current => current?.requestId === requestId ? undefined : current), []);
    const signOut = () => { spreadsheetDirty.current = false; pageRef.current = 'home'; window.history.replaceState(mergeShellHistoryState(window.history.state, tenantId, 'home', [], null), '', shellPageHref(window.location.href, 'home')); setSelectedChannel(''); setSelectedConversation(''); void auth.signOut(); };
    const admin = !!data && isAdmin(data.self.role);
    const protectedPage = page === 'invitations' || page === 'audit';
    const nav = mainNav.filter(item => item.id !== 'audit' && item.id !== 'invitations' || admin);
    const pageName = [...mainNav, ...laterNav].find(n => n.id === page)?.label ?? 'Workspace';
    return <div className="premium-root premium-shell flex h-screen h-dvh min-h-0 overflow-hidden bg-[#f7f9fd] text-slate-900">
    <aside ref={mobileNavigation} id="workspace-navigation" role={mobile ? 'dialog' : undefined} aria-modal={mobile ? true : undefined} aria-label={mobile ? 'Workspace navigation' : undefined} className={`premium-sidebar ${mobile ? 'fixed inset-y-0 left-0 z-50 flex' : 'hidden'} w-[260px] shrink-0 flex-col border-r border-slate-200 bg-white lg:relative lg:flex`}>
      <div className="premium-sidebar-brand flex h-16 shrink-0 items-center justify-between border-b border-slate-100 px-5"><button type="button" onClick={() => navigate('home')} disabled={busy} className="flex items-center gap-2.5 text-left"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-500 text-white"><Sparkles className="h-5 w-5"/></span><span><span className="block text-sm font-bold tracking-tight">MotionexAI</span><span className="block text-[10px] text-slate-400">MESSENGER</span></span></button><button ref={mobileCloseButton} type="button" aria-label="Close navigation" onClick={closeMobileNavigation} className="rounded-lg p-2 text-slate-500 lg:hidden"><X className="h-4 w-4"/></button></div>
      <div className="border-b border-slate-100 p-3"><button type="button" disabled={busy} onClick={switchWorkspace} className="premium-workspace-switch flex w-full items-center gap-3 rounded-xl bg-slate-50 p-3 text-left hover:bg-blue-50 disabled:opacity-50"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-xs font-bold text-blue-700">{getInitials(workspace.name)}</span><span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold">{workspace.name}</span><span className="block truncate text-[10px] text-slate-500">{data?.self.role ?? workspace.role} · Switch / join workspace</span></span><ChevronDown className="h-4 w-4 shrink-0 text-slate-400"/></button></div>
      <div className="flex-1 overflow-y-auto scroll-thin px-3 py-4"><p className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[.18em] text-slate-400">Workspace</p><nav aria-label="Workspace" className="premium-nav space-y-1">{nav.map(n => <button type="button" key={n.id} aria-current={page === n.id ? 'page' : undefined} disabled={busy} onClick={() => navigate(n.id)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition disabled:opacity-50 ${page === n.id ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'}`}><n.icon className="h-4 w-4"/>{n.label}</button>)}</nav>
        <p className="mb-2 mt-6 px-3 text-[10px] font-bold uppercase tracking-[.18em] text-slate-400">Joined channels</p><div className="premium-nav premium-channel-nav space-y-1">{data ? data.channels.filter(c => c.isJoined).map(c => <button key={c.channelId} type="button" disabled={busy} onClick={() => openChannel(c.channelId)} aria-current={page === 'channels' && selectedChannel === c.channelId ? 'true' : undefined} className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-blue-50 disabled:opacity-50 ${page === 'channels' && selectedChannel === c.channelId ? 'bg-blue-50 font-semibold text-blue-700' : 'text-slate-600'}`}>{c.visibility === 'private' ? <LockKeyhole className="h-3.5 w-3.5 shrink-0"/> : <Hash className="h-3.5 w-3.5 shrink-0"/>}<span className="truncate">{c.name}</span></button>) : <p className="px-3 text-xs text-slate-400">{readError ? 'Unavailable' : 'Loading…'}</p>}{data && !data.channels.some(c => c.isJoined) && <p className="px-3 text-xs text-slate-400">No joined channels.</p>}</div>
        <p className="mb-2 mt-6 px-3 text-[10px] font-bold uppercase tracking-[.18em] text-slate-400">More</p><nav aria-label="Additional features" className="premium-nav space-y-1">{laterNav.map(n => <button type="button" disabled={busy} key={n.id} onClick={() => navigate(n.id)} aria-current={page === n.id ? 'page' : undefined} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-semibold disabled:opacity-50 ${page === n.id ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:bg-slate-50'}`}><n.icon className="h-4 w-4"/>{n.label}{n.id === 'settings' && <span className="ml-auto text-[10px] font-normal text-slate-400">Partial preview</span>}</button>)}</nav>
      </div>
      <div className="premium-sidebar-profile border-t border-slate-100 p-3"><div className="flex items-center gap-3 rounded-xl p-2"><Avatar className="h-9 w-9 shrink-0">{getInitials(auth.identity!.displayName)}</Avatar><div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold">{auth.identity!.displayName}</p><p className="truncate text-[10px] text-slate-500">{auth.identity!.email ?? 'Signed in'}</p></div><button type="button" disabled={busy} onClick={signOut} title="Sign out" aria-label="Sign out" className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"><LogOut className="h-4 w-4"/></button></div></div>
    </aside>
    {mobile && <button type="button" tabIndex={-1} className="fixed inset-0 z-40 bg-slate-950/30 lg:hidden" onClick={closeMobileNavigation} aria-label="Close navigation overlay"/>}
    <main className="premium-shell-main flex min-w-0 flex-1 flex-col"><header className="premium-shell-header flex min-h-16 shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/90 px-3 py-2 backdrop-blur sm:px-6"><div className="flex min-w-0 items-center gap-2"><button ref={mobileMenuButton} type="button" aria-label="Open navigation" aria-expanded={mobile} aria-controls="workspace-navigation" onClick={() => setMobile(true)} className="rounded-lg p-2 text-slate-500 lg:hidden"><Menu className="h-4 w-4"/></button><button type="button" aria-label="Go back" disabled={busy || backStack.length === 0} onClick={back} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"><ArrowLeft className="h-4 w-4"/></button><div className="min-w-0"><p className="truncate text-base font-semibold text-slate-800">{pageName}</p><p className="truncate text-[10px] text-slate-500">{workspace.name} · Workspace</p></div></div><div className="premium-header-actions"><Button type="button" size="sm" variant="outline" disabled={busy || !data} onClick={() => navigate('search')} aria-label="Open global search"><Search className="h-4 w-4"/><span className="hidden xl:inline">Search workspace</span></Button><Button type="button" size="sm" variant="outline" disabled={busy || (!data && !readError)} onClick={() => { setNotice(''); setMutationError(''); refresh(); }}><RefreshCw className="h-4 w-4"/><span className="hidden sm:inline">Refresh workspace</span><span className="sr-only sm:hidden">Refresh workspace</span></Button></div></header>
      <div className="min-h-0 flex-1 overflow-y-auto"><div className="premium-shell-content mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-9">
        {auth.error && <div className="mb-3"><Failure message={auth.error}/></div>}
        {notice && <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
        {mutationError && <div className="mb-4"><Failure message={mutationError}/></div>}
        {busy && <div className="mb-4"><Loading>Saving to the server…</Loading></div>}
        {readError ? <Failure message={readError} retry={refresh}/> : !data ? <Loading>Loading verified workspace records…</Loading> : <fieldset disabled={busy} className="min-w-0 border-0 p-0">
          <NotificationsWorkspace visible={page === 'notifications'} onShow={() => navigate('notifications')} onOpen={target => { if (target.type === 'spreadsheet') { if (pageRef.current === 'spreadsheets' && spreadsheetDirty.current) { if (!window.confirm('Open another spreadsheet and discard unsaved edits?')) return; spreadsheetDirty.current = false; } if (navigate('spreadsheets')) setSpreadsheetOpenRequest({ spreadsheetId: target.spreadsheetId, requestId: ++spreadsheetRequestId.current }); } else if (target.type === 'meeting' || target.type === 'conversation' && target.meetingId) { setSelectedMeeting(target.type === 'meeting' ? target.meetingId : target.meetingId!); navigate('meetings'); } else if(target.type==='announcement')navigate('announcements',{type:'announcement',id:target.announcementId}); else if(target.type==='task')navigate('tasks',{type:'task',id:target.taskId}); else if(target.type==='conversation')openConversation(target.conversationId); }}/>
          <IncomingCalls data={data} onAccepted={id => { setSelectedMeeting(id); navigate('meetings'); }}/>
          {protectedPage && !admin ? <Empty>Your current role does not have access to this administration area.</Empty> : <>
            {page === 'home' && <Dashboard data={data} workspace={workspace} navigate={navigate} onChannel={openChannel}/>}
            {page === 'directory' && <Directory data={data} api={api} mutate={mutate} onInvitations={() => navigate('invitations')}/>}
            {page === 'invitations' && admin && <>{invitation && canManageInvitationRole(data.self.role, invitation.role) && <div className="mb-4"><InvitationToken key={invitation.invitationId} invitation={invitation} onDismiss={() => setInvitation(null)}/></div>}<Invitations data={data} api={api} mutate={mutate} onAccessLost={adminAccessLost} onCreated={value => { if (mounted.current && value.tenantId === tenantId)
                setInvitation(value); }}/></>}
            {page === 'departments' && <Structure key="departments" kind="department" data={data} api={api} mutate={mutate} selected={department} onSelect={setDepartment}/>}
            {page === 'teams' && <Structure key="teams" kind="team" data={data} api={api} mutate={mutate} selected={team} onSelect={setTeam}/>}
            {page === 'channels' && <Channels data={data} api={api} mutate={mutate} selected={selectedChannel} onSelect={onChannelSelection} onAccessLost={channelAccessLost}/>}
            {page === 'messages' && <MessagingWorkspace membershipId={data.self.membershipId} workspaceData={data} initialConversationId={selectedConversation || undefined} initialMembershipId={messageMembership || undefined} onSelectionChange={onConversationSelection} onManageChannels={() => navigate('channels')}/>}
            {page === 'spreadsheets' && (spreadsheetClient ? <SpreadsheetsWorkspace key={`${tenantId}:${userId}:${data.self.membershipId}`} client={spreadsheetClient} tenantId={tenantId} membershipId={data.self.membershipId} ownerName={id => data.members.find(member => member.membershipId === id)?.displayName} openRequest={spreadsheetOpenRequest} onOpenRequestConsumed={consumeSpreadsheetRequest} onDirtyChange={onSpreadsheetDirtyChange}/> : <Loading>Opening secure spreadsheet workspace…</Loading>)}
            {page === 'audit' && admin && <Audit data={data} api={api} onAccessLost={adminAccessLost}/>}
            {page === 'announcements' && <AnnouncementsWorkspace key={`${tenantId}:${userId}:${data.self.role}`} data={data} selectedId={selectedAnnouncement} onClearSelection={()=>navigate('announcements')}/>}
            {page === 'tasks' && <TasksWorkspace key={`${tenantId}:${userId}:${data.self.role}`} data={data} selectedId={selectedTask} onClearSelection={()=>navigate('tasks')}/>}
            {page === 'meetings' && <MeetingsWorkspace data={data} initialMeetingId={selectedMeeting}/>}
            {page !== 'meetings' && page !== 'notifications' && isPreviewPage(page) && <PreviewWorkspace page={page} data={data} workspace={workspace} navigate={navigate} onChannel={openChannel} onSwitchWorkspace={switchWorkspace} onConversation={openConversation} onEmployee={openEmployee} onStructure={openStructure}/>}
          </>}
        </fieldset>}
        <p className="mt-8 text-xs text-slate-400">MotionexAI Messenger · Organization administration · Server-authorized workspace data</p>
      </div></div>
    </main>
  </div>;
}
