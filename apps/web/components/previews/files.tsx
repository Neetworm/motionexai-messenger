'use client';

import { useRef, useState } from 'react';
import { FileText, FolderOpen, UploadCloud, ShieldCheck, LockKeyhole, X, Paperclip } from 'lucide-react';
import { Button, Panel, PreviewHeading, PreviewBadge, PreviewNotice, ChoiceBar } from './common';

const filters = [{ id: 'all', label: 'All files' }, { id: 'shared', label: 'Shared with me' }, { id: 'uploads', label: 'My uploads' }] as const;
interface SelectedFile { id: number; name: string; size: number; type: string }
function fileSize(bytes: number) { return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`; }

export function FilesPreview() {
  const [filter, setFilter] = useState<(typeof filters)[number]['id']>('all');
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [limited, setLimited] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const nextId = useRef(0);
  const selectFiles = (list: FileList | null) => {
    if (!list?.length) return;
    // Retain only local metadata, not File objects, paths or file bytes.
    const selected = Array.from(list).slice(0, 20).map(f => ({ id: ++nextId.current, name: f.name, size: f.size, type: f.type }));
    setFiles(selected); setLimited(list.length > 20);
  };
  const clear = () => { setFiles([]); setLimited(false); if (input.current) input.current.value = ''; };
  return <div className="space-y-5"><PreviewHeading title="Files & sharing" detail="Explore the future workspace file library and attachment selection flow."/>
    <PreviewNotice><strong>File services are not connected.</strong> Selecting files displays local metadata only. No file contents are read, uploaded, scanned, shared or saved by this preview.</PreviewNotice>
    <div className="grid gap-5 lg:grid-cols-[1.35fr_.8fr]">
      <Panel title="Workspace files" detail="The future server-authorized file library"><ChoiceBar items={filters} value={filter} onChange={setFilter} label="File library categories"/><div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-12 text-center"><FolderOpen className="mx-auto h-10 w-10 text-blue-400"/><h2 className="mt-4 text-base font-semibold">{filters.find(f => f.id === filter)?.label}</h2><p className="mt-2 text-sm text-slate-500">File listing and downloads are coming soon. No workspace file records are simulated.</p></div></Panel>
      <Panel title="Attachment selection" detail="Local interaction preview"><div className="rounded-2xl border border-dashed border-blue-200 bg-blue-50/50 p-5 text-center"><UploadCloud className="mx-auto h-8 w-8 text-blue-600"/><p className="mt-3 text-sm font-semibold">Choose files on this device</p><p className="mt-1 text-xs text-slate-500">Select up to 20 files to preview their names and sizes.</p><input ref={input} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Select local files for preview" onChange={e => { selectFiles(e.currentTarget.files); e.currentTarget.value = ''; }}/><Button type="button" className="mt-4" onClick={() => input.current?.click()}><Paperclip className="h-4 w-4"/>Choose files</Button></div>
        {limited && <p role="status" className="text-xs text-blue-700">Only the first 20 selected files are shown.</p>}
        {files.length > 0 && <><div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold text-slate-600">Local selection · {files.length}</p><Button type="button" size="sm" variant="outline" onClick={clear}>Clear all</Button></div><ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">{files.map(f => <li key={f.id} className="flex items-center gap-3 p-3"><FileText className="h-5 w-5 shrink-0 text-blue-600"/><div className="min-w-0 flex-1"><p className="break-all text-sm font-medium">{f.name}</p><p className="break-all text-xs text-slate-500">{fileSize(f.size)} · {f.type || 'Type unavailable'}</p></div><button type="button" aria-label={`Remove ${f.name} from local selection`} onClick={() => setFiles(old => old.filter(x => x.id !== f.id))} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-blue-500"><X className="h-4 w-4"/></button></li>)}</ul></>}
        <Button type="button" disabled className="h-auto min-h-10 w-full whitespace-normal"><UploadCloud className="h-4 w-4"/>Upload and share · Coming soon</Button>
      </Panel>
    </div>
    <Panel title="Secure sharing roadmap" detail="These controls are not active in the preview"><div className="grid gap-3 sm:grid-cols-2">{[{ icon: ShieldCheck, title: 'Malware quarantine and scanning' }, { icon: LockKeyhole, title: 'Authorized downloads and scoped links' }].map(x => <div key={x.title} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3"><x.icon className="h-5 w-5 shrink-0 text-blue-600"/><span className="min-w-0 flex-1 text-sm font-medium">{x.title}</span><PreviewBadge>Coming soon</PreviewBadge></div>)}</div></Panel>
  </div>;
}
