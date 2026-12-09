'use client';

import * as React from 'react';
import { ArrowLeft, Hash, LockKeyhole, MessageSquare, RefreshCw, Send, Users, Wifi, WifiOff } from 'lucide-react';
import { Avatar, Button, getInitials } from '@motionexai/ui';
import type { AttachmentView, ConversationView, MessageView } from '@motionexai/contracts';
import { AttachmentDownload, AttachmentPicker } from '@/components/files/file-actions';
import { useAuth } from '@/lib/auth-provider';
import { MessagingApi } from '@/lib/messaging/api';
import { MessagingRealtime } from '@/lib/messaging/realtime';
import { canCompose, compareSequence, conversationPeerId, conversationTitle, decideSelectionRestoration, receiptLabel } from '@/lib/messaging/model';
import { initialMessagingState, MessagingStore, type MessagingState } from '@/lib/messaging/store';
import type { SessionRequestRunner } from '@/lib/workspace-api';
import { canManageChannel, type WorkspaceData } from '@/lib/workspace-data';

export interface MessagingWorkspaceProps {
  /** Actual F-01 data.self.membershipId, not the global user ID. */
  membershipId: string;
  workspaceData: WorkspaceData;
  initialChannelId?: string;
  initialMembershipId?: string;
  initialConversationId?: string;
  onSelectionChange?: (conversationId: string | null) => void;
  onManageChannels?: () => void;
}

/** Integration boundary: F-01 owns authentication and the workspace shell. */
export function MessagingWorkspace(props: MessagingWorkspaceProps) {
  const auth = useAuth();
  if (auth.status !== 'authenticated' || !auth.identity || !auth.activeWorkspace) return null;
  return <ScopedMessaging key={`${auth.identity.userId}:${auth.activeWorkspace.tenantId}:${props.membershipId}:${auth.activeWorkspace.role}`}
    {...props} userId={auth.identity.userId} tenantId={auth.activeWorkspace.tenantId} run={auth.runSessionRequest}
    sessionRevision={auth.identity} workspaceRevision={auth.activeWorkspace} />;
}

interface ScopedProps extends MessagingWorkspaceProps {
  userId: string;
  tenantId: string;
  run: SessionRequestRunner;
  sessionRevision: object;
  workspaceRevision: object;
}
const buttonClass = 'w-full rounded-xl border border-transparent px-3 py-2.5 text-left text-sm hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50';
const fieldClass = 'min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';

function ScopedMessaging({ userId, tenantId, membershipId, workspaceData, run, sessionRevision, workspaceRevision, initialChannelId, initialMembershipId, initialConversationId, onSelectionChange, onManageChannels }: ScopedProps) {
  const [state, setState] = React.useState(initialMessagingState);
  const [search, setSearch] = React.useState('');
  const [peer, setPeer] = React.useState('');
  const [channelNotice, setChannelNotice] = React.useState('');
  const controller = React.useRef<MessagingStore | null>(null);
  const requested = React.useRef('');
  const archiveApi = React.useMemo(() => new MessagingApi(run, userId, tenantId), [run, userId, tenantId]);
  const archiveChannel = async (channelId: string, name: string) => {
    if (!window.confirm(`Archive #${name}? Existing history is preserved and new participation is blocked.`)) return;
    setChannelNotice('');
    try { await archiveApi.archiveChannel(channelId); controller.current?.refresh(); setChannelNotice(`Channel #${name} archived.`); }
    catch (error) { setChannelNotice(error instanceof Error ? error.message : 'Channel could not be archived.'); }
  };
  React.useEffect(() => {
    setState(initialMessagingState()); requested.current = '';
    const api = new MessagingApi(run, userId, tenantId);
    let store: MessagingStore;
    const realtime = new MessagingRealtime(tenantId, {
      connection: (connected, reason) => store.connection(connected, reason),
      message: () => store.hint(),
      receipt: event => store.receipt(event),
      presence: event => store.presence(event),
    });
    store = new MessagingStore(api, realtime, membershipId, setState, undefined, onSelectionChange);
    controller.current = store; store.start();
    return () => { controller.current = null; store.stop(); };
  }, [run, userId, tenantId, membershipId, onSelectionChange]);
  // F-01 publishes a new identity/workspace object on silent session renewal.
  // A fresh queued snapshot also detects token rotation on the periodic poll.
  React.useEffect(() => { controller.current?.refresh(); }, [sessionRevision, workspaceRevision]);
  React.useEffect(() => {
    if (state.phase !== 'ready' || state.busy || state.stale) return;
    const target = initialConversationId ? `conversation:${initialConversationId}` : initialChannelId ? `channel:${initialChannelId}` : initialMembershipId ? `direct:${initialMembershipId}` : '';
    const request = decideSelectionRestoration(requested.current, target);
    requested.current = request.requested;
    if (!request.restore) return;
    if (initialConversationId) controller.current?.openAuthorized(initialConversationId);
    else if (initialChannelId) controller.current?.channel(initialChannelId);
    else if (initialMembershipId) controller.current?.direct(initialMembershipId);
  }, [state.phase, state.busy, state.stale, initialConversationId, initialChannelId, initialMembershipId]);

  const selected = state.conversations.find(c => c.id === state.selected);
  const channels = state.channels;
  const filter = search.trim().toLowerCase();
  const existing = state.conversations.filter(c => !filter || conversationTitle(c, membershipId, state.members, channels).toLowerCase().includes(filter));
  const unresolvedChannels = channels.filter(ch => !state.conversations.some(c => c.channelId === ch.channelId) && (!filter || ch.name.toLowerCase().includes(filter)));
  const people = state.members.filter(m => m.status === 'active' && m.membershipId !== membershipId);
  const presence = (id: string) => state.connected ? state.presence[id] : undefined;
  const count = (id: string) => !state.stale ? state.unread[id] : undefined;
  const unreadTotal = Object.values(state.unread).reduce((total, value) => total + value, 0);
  return <section aria-label="Workspace messaging" className="premium-messaging space-y-4 text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-[10px] font-bold uppercase tracking-[.2em] text-blue-600">Workspace · Collaboration</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">Messages</h1><p className="text-sm text-slate-500">Direct conversations and organization channels</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${state.connected ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
          {state.connected ? <Wifi className="h-3.5 w-3.5"/> : <WifiOff className="h-3.5 w-3.5"/>}{state.connected ? 'Realtime connected' : 'Realtime disconnected'}
        </span>
        <Button type="button" variant="outline" size="sm" onClick={() => controller.current?.refresh()}><RefreshCw className="h-4 w-4"/> Refresh</Button>
        {!state.connected && <Button type="button" variant="outline" size="sm" onClick={() => controller.current?.retryConnection()}>Reconnect</Button>}
        <Button type="button" variant="outline" size="sm" disabled={state.phase !== 'ready' || state.busy || state.stale || (unreadTotal === 0 && !state.warning.includes('Unread counts unavailable'))} onClick={() => controller.current?.markAllRead()}>Mark all as read{unreadTotal > 0 ? ` (${unreadTotal})` : ''}</Button>
      </div>
    </header>
    <p className="text-xs text-slate-500" role="status">{state.connectionNote}{state.stale ? ' · Last verified data may be stale; sending is paused.' : ''}</p>
    {channelNotice && <p className="rounded-lg border border-blue-200 bg-blue-50 p-2 text-xs text-blue-800" role="status">{channelNotice}</p>}
    {state.warning && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">{state.warning}</p>}
    {state.error && <div role="alert" className="break-words rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{state.error} <button type="button" className="ml-1 font-semibold underline" onClick={() => controller.current?.refresh()}>Retry refresh</button></div>}
    {state.phase === 'loading' ? <div role="status" className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Loading authorized conversations…</div> : state.phase === 'error' ? <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Messaging is unavailable. Refresh after checking your connection and session.</div> : <div className="premium-message-grid grid min-h-[30rem] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm md:grid-cols-[minmax(15rem,0.8fr)_minmax(0,2fr)]">
      <aside className={`premium-conversation-list ${selected ? 'hidden md:flex' : 'flex'} min-w-0 flex-col border-slate-200 md:border-r`}>
        <div className="space-y-3 border-b border-slate-100 p-4">
          <label className="block text-xs font-semibold text-slate-600">Find a conversation<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search messages list" className={`${fieldClass} mt-1 w-full`}/></label>
          <form onSubmit={e => { e.preventDefault(); if (peer) { controller.current?.direct(peer); setPeer(''); } }} className="space-y-2">
            <label htmlFor="f02-peer" className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><Users className="h-4 w-4"/> New direct conversation</label>
            <select id="f02-peer" value={peer} onChange={e => setPeer(e.target.value)} className={`${fieldClass} w-full`}><option value="">{people.length ? 'Select an employee' : 'No other active employees'}</option>{people.map(m => <option value={m.membershipId} key={m.membershipId}>{m.displayName} · {m.email ?? m.role}</option>)}</select>
            <Button type="submit" size="sm" className="w-full" disabled={!peer || state.busy || state.stale}>Open conversation</Button>
          </form>
        </div>
        <div className="max-h-[55vh] min-h-0 flex-1 space-y-4 overflow-y-auto p-3 md:max-h-[65vh]">
          <div><h2 className="px-2 pb-2 text-[10px] font-bold uppercase tracking-[.15em] text-slate-400">Conversations</h2>
            {existing.length === 0 && <p className="px-2 py-2 text-xs text-slate-500">{filter ? 'No matching conversations.' : 'No conversations yet. Choose an employee or channel.'}</p>}
            {existing.map(c => {
              const ch = channels.find(x => x.channelId === c.channelId);
              const peerId = conversationPeerId(c, membershipId, state.members);
              const label = conversationTitle(c, membershipId, state.members, channels);
              const observed = c.kind === 'direct' && peerId ? presence(peerId) : undefined;
              const unread = count(c.id);
              return <button type="button" key={c.id} disabled={state.busy || state.stale} aria-current={selected?.id === c.id ? 'true' : undefined} onClick={() => controller.current?.select(c.id)} className={`${buttonClass} flex items-center gap-2.5 ${selected?.id === c.id ? 'border-blue-100 bg-blue-50 text-blue-800' : 'text-slate-700'}`}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-blue-600">{c.kind === 'direct' ? <MessageSquare className="h-4 w-4"/> : ch?.visibility === 'private' ? <LockKeyhole className="h-4 w-4"/> : <Hash className="h-4 w-4"/>}</span>
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold" title={label}>{label}</span><span className="block truncate text-[11px] text-slate-500">{c.kind === 'direct' ? observed ? `${observed === 'online' ? 'Online' : 'Offline'} · observed` : 'Presence unknown' : `${ch?.visibility === 'private' ? 'Private' : 'Public'}${ch?.isJoined || ch?.isDefault ? ' · joined' : ' · read only'}`}</span></span>
                {unread === undefined ? <span className="text-xs text-slate-400" aria-label="Unread count unavailable">—</span> : unread > 0 ? <span aria-label={`${unread} unread`} className="shrink-0 rounded-full bg-blue-600 px-2 py-0.5 text-xs font-semibold text-white">{unread}</span> : <span className="sr-only">0 unread</span>}
              </button>;
            })}
          </div>
          <div><h2 className="px-2 pb-2 text-[10px] font-bold uppercase tracking-[.15em] text-slate-400">Available channels</h2>
            {unresolvedChannels.length === 0 && <p className="px-2 text-xs text-slate-500">No additional matching channels.</p>}
            {unresolvedChannels.map(ch => <button key={ch.channelId} type="button" disabled={state.busy || state.stale} onClick={() => controller.current?.channel(ch.channelId)} className={`${buttonClass} flex items-center gap-2 text-slate-700`}>
              {ch.visibility === 'private' ? <LockKeyhole className="h-4 w-4 shrink-0 text-blue-600"/> : <Hash className="h-4 w-4 shrink-0 text-blue-600"/>}<span className="min-w-0 flex-1 truncate font-medium">{ch.name}</span><span className="shrink-0 text-[10px] text-slate-500">{ch.isJoined || ch.isDefault ? 'Joined' : 'Read only'}</span>
            </button>)}
            {onManageChannels && <button type="button" onClick={onManageChannels} className="mt-2 px-2 text-xs font-semibold text-blue-700 underline">Manage channel membership</button>}
          </div>
        </div>
      </aside>
      {selected ? <Thread key={selected.id} conversation={selected} state={state} selfId={membershipId} store={controller} onManageChannels={onManageChannels} canArchive={!!selected.channelId && !!state.channels.find(ch => ch.channelId === selected.channelId && canManageChannel(workspaceData, ch))} onArchiveChannel={archiveChannel}/> : <div className="hidden min-h-[30rem] flex-col items-center justify-center bg-[#f7f9fd] p-8 text-center md:flex"><div className="mb-4 rounded-2xl bg-blue-100 p-4 text-blue-600"><MessageSquare className="h-8 w-8"/></div><h2 className="font-semibold">Select a conversation</h2><p className="mt-1 max-w-xs text-sm text-slate-500">Open a direct conversation or an authorized channel to view persisted messages.</p></div>}
    </div>}
  </section>;
}

function Thread({ conversation, state, selfId, store, onManageChannels, canArchive, onArchiveChannel }: { conversation: ConversationView; state: MessagingState; selfId: string; store: React.MutableRefObject<MessagingStore | null>; onManageChannels?: () => void; canArchive: boolean; onArchiveChannel: (channelId: string, name: string) => void }) {
  const [draft, setDraft] = React.useState('');
  const [attachment, setAttachment] = React.useState<AttachmentView | null>(null);
  const [attachmentBusy, setAttachmentBusy] = React.useState(false);
  const scroll = React.useRef<HTMLDivElement | null>(null);
  const nearBottom = React.useRef(true);
  const olderAnchor = React.useRef<{ height: number; top: number } | null>(null);
  const last = state.messages.at(-1)?.id;
  const first = state.messages[0]?.id;
  const selectedChannel = state.channels.find(ch => ch.channelId === conversation.channelId);
  const peerId = conversationPeerId(conversation, selfId, state.members);
  const title = conversationTitle(conversation, selfId, state.members, state.channels);
  const canSend = canCompose(conversation, selfId, state.channels, state.members);
  const readCurrent = state.ownRead !== null && compareSequence(state.ownRead, state.cursor) >= 0;
  const pending = state.pending.filter(p => p.conversationId === conversation.id);
  React.useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    if (olderAnchor.current) { const anchor = olderAnchor.current; element.scrollTop = anchor.top + element.scrollHeight - anchor.height; olderAnchor.current = null; }
    else if (nearBottom.current) element.scrollTop = element.scrollHeight;
  }, [first, last, pending.length, state.historyReady]);
  React.useEffect(() => { if (!state.busy) olderAnchor.current = null; }, [state.busy]);
  const submit = () => { if (attachmentBusy) return; if (store.current?.send(draft.trim() || (attachment ? 'Shared a file' : ''), attachment?.id)) { setDraft(''); setAttachment(null); nearBottom.current = true; } };
  const person = (m: MessageView) => state.members.find(x => x.membershipId === m.senderMembershipId);
  return <div className="premium-thread flex min-w-0 flex-col bg-[#f7f9fd]">
    <header className="premium-thread-header flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-3 sm:px-5">
      <div className="flex min-w-0 flex-1 items-center gap-2"><button type="button" aria-label="Back to conversations" className="rounded-lg p-2 text-slate-500 hover:bg-blue-50 md:hidden" onClick={() => store.current?.back()} disabled={state.busy}><ArrowLeft className="h-4 w-4"/></button><div className="min-w-0"><h2 className="truncate text-sm font-bold" title={title}>{conversation.kind === 'channel' ? '# ' : ''}{title}</h2><p className="truncate text-xs text-slate-500">{conversation.kind === 'direct' ? peerId ? `Direct conversation · ${state.connected ? state.presence[peerId] ?? 'presence unknown' : 'presence unknown'}` : 'Participant unavailable' : `${selectedChannel?.visibility === 'private' ? 'Private' : 'Public'} channel · ${canSend ? 'Posting permitted by current membership' : 'Read only'}`}</p></div></div>
      <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" disabled={state.busy || state.stale || !state.historyReady || state.cursor === '0' || readCurrent} onClick={() => store.current?.markRead()}>{readCurrent ? 'Marked read' : 'Mark read'}</Button>{canArchive && selectedChannel && <Button type="button" variant="destructive" size="sm" disabled={state.busy || state.stale} onClick={() => onArchiveChannel(selectedChannel.channelId, selectedChannel.name)}>Archive channel</Button>}</div>
    </header>
    <div ref={scroll} onScroll={e => { const el = e.currentTarget; nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100; }} className="h-[46vh] min-h-[16rem] flex-1 overflow-y-auto p-3 sm:p-5 md:h-[54vh]" aria-label="Message history" tabIndex={0}>
      {state.hasOlder && <div className="mb-4 text-center"><Button type="button" size="sm" variant="outline" disabled={state.busy || state.stale} onClick={() => { const el = scroll.current; if (el) olderAnchor.current = { height: el.scrollHeight, top: el.scrollTop }; store.current?.older(); }}>Load older messages</Button></div>}
      {!state.historyReady ? <p role="status" className="py-10 text-center text-sm text-slate-500">Loading message history…</p> : state.messages.length === 0 && pending.length === 0 ? <p className="py-10 text-center text-sm text-slate-500">No messages yet. {canSend ? 'Start the conversation below.' : 'Messages will appear when authorized members post.'}</p> : null}
      <ol className="space-y-4" aria-label="Persisted messages">
        {state.messages.map(m => { const mine = m.senderMembershipId === selfId; const name = mine ? 'You' : person(m)?.displayName ?? 'Organization member'; const timestamp = new Date(m.createdAt); return <li key={m.id} className={`flex items-start gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
          {!mine && <Avatar className="mt-4 h-8 w-8 shrink-0">{getInitials(name)}</Avatar>}
          <div className="min-w-0 max-w-[85%] sm:max-w-[76%]"><div className={`mb-1 flex flex-wrap gap-2 text-[11px] text-slate-500 ${mine ? 'justify-end' : ''}`}><span className="font-semibold">{name}</span><time dateTime={m.createdAt}>{Number.isNaN(timestamp.getTime()) ? 'Time unavailable' : timestamp.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time></div><div className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${mine ? 'rounded-tr-sm bg-blue-600 text-white' : 'rounded-tl-sm border border-slate-200 bg-white text-slate-800'}`} style={{ overflowWrap: 'anywhere' }}>{m.content}</div>{m.attachment && <AttachmentDownload file={m.attachment}/>} {mine && <div className="mt-1 text-right text-[10px] font-medium text-slate-500">{receiptLabel(m, state.receipts, selfId, conversation.kind === 'direct', peerId ?? undefined)}</div>}</div>
        </li>; })}
      </ol>
      {pending.map(p => <div key={p.clientMessageId} className="mt-4 flex justify-end"><div className="max-w-[85%] min-w-0"><div className="whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-sm text-slate-700" style={{ overflowWrap: 'anywhere' }}>{p.content}{p.attachmentId && <span className="block text-xs">Attachment included</span>}</div><div className="mt-1 flex flex-wrap items-center justify-end gap-2 text-[11px]"><span className={p.status === 'failed' ? 'text-rose-700' : 'text-slate-500'}>{p.status === 'failed' ? 'Not confirmed · retry safely' : 'Sending…'}</span>{p.status === 'failed' && <button type="button" disabled={state.busy || state.stale || !canSend} className="font-semibold text-blue-700 underline disabled:opacity-50" onClick={() => store.current?.retry(p.clientMessageId)}>Retry same message</button>}</div>{p.error && <p className="break-words text-right text-[11px] text-rose-700">{p.error}</p>}</div></div>)}
    </div>
    <footer className="premium-composer space-y-2 border-t border-slate-200 bg-white p-3 sm:p-4">
      <p className="text-[11px] text-slate-500" role="status">{state.syncing ? 'Synchronizing confirmed message history…' : state.connected ? 'Receipts and presence reflect observed server events only.' : 'Realtime disconnected. REST send and synchronization may still work.'}</p>
      {!canSend ? <div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">{conversation.kind === 'direct' ? 'Posting is unavailable until an active counterpart is verified. Choose the employee from the direct conversation picker.' : 'You can read this channel, but posting requires active channel membership.'} {conversation.kind === 'channel' && onManageChannels && <button type="button" className="font-semibold text-blue-700 underline" onClick={onManageChannels}>Manage membership</button>}</div> : <form onSubmit={e => { e.preventDefault(); submit(); }} className="space-y-1">
        <AttachmentPicker value={attachment} onChange={setAttachment} onBusy={setAttachmentBusy} disabled={state.busy || state.stale || !state.historyReady}/><div className="flex items-end gap-2"><label className="sr-only" htmlFor="f02-message">Message</label><textarea id="f02-message" rows={2} maxLength={10000} value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !state.busy && !state.stale && state.historyReady) { e.preventDefault(); submit(); } }} placeholder="Write a message…" className={`${fieldClass} min-h-12 flex-1 resize-y`} disabled={state.stale || !state.historyReady}/><Button type="submit" disabled={state.busy || state.stale || !state.historyReady || attachmentBusy || (!draft.trim() && !attachment)} className="shrink-0"><Send className="h-4 w-4"/> Send</Button></div>
        <div className="flex justify-between gap-2 text-[10px] text-slate-400"><span>Enter to send · Shift + Enter for a new line</span><span>{draft.length}/10,000</span></div>
      </form>}
    </footer>
  </div>;
}
