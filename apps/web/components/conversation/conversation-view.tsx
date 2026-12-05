'use client';

import * as React from 'react';
import { Hash, Users, Pin, Send, Paperclip, FileText, Image as ImageIcon, X, Search, CheckCheck } from 'lucide-react';
import { Avatar, Button, getInitials } from '@motionexai/ui';

interface Attachment { name: string; size: number; type: string }
interface Message { id: string; author: string; content: string; at: number; attachment?: Attachment }
interface Props {
  channelId: string;
  channelLabel: string;
  channelType: 'channel' | 'dm';
  onOpenMembers: () => void;
  onOpenInfo: () => void;
  onMessageActivity?: () => void;
}

const STORAGE_PREFIX = 'motionexai-demo-messages:';
const seed: Message[] = [
  { id: 'welcome', author: 'Maya Chen', content: 'Welcome to the workspace! Use this channel to share updates, ask questions, and keep everyone aligned.', at: Date.now() - 1000 * 60 * 52 },
  { id: 'update', author: 'Arjun Mehta', content: 'I have added the latest product notes. Take a look and share your feedback here.', at: Date.now() - 1000 * 60 * 24 },
];

function loadMessages(channelId: string): Message[] {
  if (typeof window === 'undefined') return seed;
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + channelId);
    return raw ? JSON.parse(raw) as Message[] : seed;
  } catch { return seed; }
}
function timeLabel(value: number) {
  return new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).format(value);
}
function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ConversationView({ channelId, channelLabel, channelType, onOpenMembers, onOpenInfo, onMessageActivity }: Props) {
  const [messages, setMessages] = React.useState<Message[]>(() => loadMessages(channelId));
  const [draft, setDraft] = React.useState('');
  const [attachment, setAttachment] = React.useState<Attachment | null>(null);
  const [query, setQuery] = React.useState('');
  const hydratedChannelRef = React.useRef(channelId);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    hydratedChannelRef.current = '';
    setMessages(loadMessages(channelId)); setDraft(''); setAttachment(null); setQuery('');
  }, [channelId]);
  React.useEffect(() => {
    // Avoid writing the previous channel's messages under the newly selected channel key.
    if (hydratedChannelRef.current !== channelId) { hydratedChannelRef.current = channelId; return; }
    try { window.localStorage.setItem(STORAGE_PREFIX + channelId, JSON.stringify(messages)); } catch { /* storage may be unavailable */ }
  }, [channelId, messages]);
  React.useEffect(() => { const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight; }, [messages, channelId]);

  const send = () => {
    const content = draft.trim();
    if (!content && !attachment) return;
    const next: Message = { id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, author: 'You', content, at: Date.now(), ...(attachment ? { attachment } : {}) };
    setMessages(previous => [...previous, next]);
    setDraft(''); setAttachment(null); onMessageActivity?.();
  };

  const chooseFile = (file?: File) => {
    if (!file) return;
    setAttachment({ name: file.name, size: file.size, type: file.type || 'application/octet-stream' });
  };
  const visibleMessages = messages.filter(message => !query.trim() || `${message.author} ${message.content} ${message.attachment?.name ?? ''}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-[#f7f9fd]">
      <header className="flex items-center justify-between border-b border-slate-200/80 bg-white/90 px-5 py-4 backdrop-blur">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">{channelType === 'channel' ? <Hash className="h-5 w-5"/> : <Users className="h-5 w-5"/>}</span>
          <div className="min-w-0"><h2 className="truncate text-sm font-semibold text-slate-900">{channelLabel}</h2><p className="text-xs text-slate-500">{channelType === 'channel' ? 'Team channel' : 'Direct conversation'} · Demo workspace</p></div>
        </div>
        <div className="flex items-center gap-1"><button onClick={onOpenMembers} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Members"><Users className="h-4 w-4"/></button><button onClick={onOpenInfo} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Channel details"><Pin className="h-4 w-4"/></button></div>
      </header>

      <div className="border-b border-slate-200/70 bg-white px-5 py-2"><div className="mx-auto flex max-w-4xl items-center gap-2 rounded-lg bg-slate-50 px-3 py-2"><Search className="h-4 w-4 text-slate-400"/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Find in this conversation…" className="w-full bg-transparent text-xs text-slate-700 outline-none placeholder:text-slate-400"/><span className="text-[10px] text-slate-400">{visibleMessages.length}/{messages.length}</span></div></div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-6">
        <div className="mx-auto max-w-4xl space-y-5">
          <div className="py-3 text-center"><span className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-medium text-slate-500">Today</span></div>
          {visibleMessages.map(message => {
            const mine = message.author === 'You';
            return <article key={message.id} className={`flex gap-3 ${mine ? 'flex-row-reverse' : ''}`}>
              <Avatar className="h-9 w-9 shrink-0">{getInitials(message.author)}</Avatar>
              <div className={`flex max-w-[78%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
                <div className="mb-1 flex items-center gap-2"><span className="text-xs font-semibold text-slate-800">{message.author}</span><span className="text-[10px] text-slate-400">{timeLabel(message.at)}</span></div>
                {message.content && <p className={`whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-6 shadow-sm ${mine ? 'rounded-tr-md bg-blue-600 text-white' : 'rounded-tl-md border border-slate-200/80 bg-white text-slate-700'}`}>{message.content}</p>}
                {message.attachment && <div className={`mt-2 flex items-center gap-3 rounded-xl border p-3 ${mine ? 'border-blue-200 bg-blue-50' : 'border-slate-200 bg-white'}`}><span className="rounded-lg bg-blue-100 p-2 text-blue-700"><FileText className="h-4 w-4"/></span><div className="min-w-0"><p className="max-w-56 truncate text-xs font-semibold text-slate-800">{message.attachment.name}</p><p className="text-[10px] text-slate-500">{formatSize(message.attachment.size)} · Local demo attachment</p></div></div>}
                {mine && <span className="mt-1 flex items-center gap-1 text-[10px] text-slate-400">Saved locally <CheckCheck className="h-3 w-3 text-blue-500"/></span>}
              </div>
            </article>;
          })}
          {visibleMessages.length === 0 && <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center"><Search className="mx-auto h-6 w-6 text-slate-300"/><p className="mt-2 text-sm font-medium text-slate-600">No matching messages</p><p className="text-xs text-slate-400">Try another search term.</p></div>}
        </div>
      </div>

      <footer className="border-t border-slate-200/80 bg-white p-4">
        <div className="mx-auto max-w-4xl">
          {attachment && <div className="mb-2 flex items-center justify-between rounded-lg border border-blue-100 bg-blue-50 px-3 py-2"><div className="flex items-center gap-2 text-xs text-blue-800"><Paperclip className="h-3.5 w-3.5"/><span className="max-w-xs truncate font-medium">{attachment.name}</span><span className="text-blue-500">{formatSize(attachment.size)}</span></div><button onClick={() => setAttachment(null)} aria-label="Remove attachment" className="rounded p-1 hover:bg-blue-100"><X className="h-3.5 w-3.5"/></button></div>}
          <div className="flex items-end gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-[0_4px_20px_rgba(15,23,42,0.04)] focus-within:border-blue-300 focus-within:ring-4 focus-within:ring-blue-50">
            <input ref={fileRef} type="file" className="hidden" onChange={event => chooseFile(event.target.files?.[0])}/>
            <button type="button" onClick={() => fileRef.current?.click()} className="rounded-xl p-2.5 text-slate-400 hover:bg-slate-100 hover:text-blue-600" aria-label="Attach a file"><Paperclip className="h-4 w-4"/></button>
            <textarea value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); } }} rows={1} placeholder={`Message ${channelType === 'channel' ? '#' : ''}${channelLabel}`} className="max-h-28 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-slate-800 outline-none placeholder:text-slate-400"/>
            <Button type="button" size="icon" onClick={send} disabled={!draft.trim() && !attachment} aria-label="Send message" className="h-10 w-10 rounded-xl"><Send className="h-4 w-4"/></Button>
          </div>
          <p className="mt-2 flex items-center justify-between px-1 text-[10px] text-slate-400"><span>Enter to send · Shift + Enter for a new line</span><span>Local demo · Saved in this browser</span></p>
        </div>
      </footer>
    </section>
  );
}

export function ConversationEmptyState({ onOpenMobileNav, onSelectChannel }: { onOpenMobileNav: () => void; onSelectChannel?: () => void }) {
  return <section className="flex h-full flex-1 flex-col items-center justify-center bg-[#f7f9fd] px-6 text-center"><div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-500 text-white shadow-lg shadow-blue-200"><ImageIcon className="h-7 w-7"/></div><p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-600">Your workspace, connected</p><h2 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">Good work happens together.</h2><p className="mt-2 max-w-md text-sm leading-6 text-slate-500">Choose a channel from the sidebar to catch up, share an update, or start a conversation with your team.</p><div className="mt-6 flex gap-2"><Button onClick={onOpenMobileNav} className="rounded-xl">Browse channels</Button>{onSelectChannel && <Button variant="outline" onClick={onSelectChannel} className="rounded-xl">Open general</Button>}</div><p className="mt-8 text-[11px] text-slate-400">MotionexAI · Local portfolio preview</p></section>;
}
