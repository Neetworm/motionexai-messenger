'use client';
import * as React from 'react';
import { Download, Paperclip, X } from 'lucide-react';
import type { AttachmentView, FileView } from '@motionexai/contracts';
import { Button } from '@motionexai/ui';
import { saveDownload } from '@/lib/files-api';
import { useFilesApi } from './use-files-api';
export const fileSize=(n:number)=>n<1024?`${n} B`:n<1048576?`${(n/1024).toFixed(1)} KB`:`${(n/1048576).toFixed(1)} MB`;
const message=(e:unknown)=>e instanceof Error?e.message:'File request failed';
export function AttachmentDownload({file}:{file:AttachmentView}){
  const {api,key}=useFilesApi();return api?<DownloadAction key={`${key}:${file.id}`} api={api} file={file}/>:null;
}
function DownloadAction({api,file}:{api:NonNullable<ReturnType<typeof useFilesApi>['api']>;file:AttachmentView}){
  const [busy,setBusy]=React.useState(false);const [error,setError]=React.useState('');const life=React.useRef<AbortController|null>(null);
  React.useEffect(()=>{const c=new AbortController();life.current=c;return()=>c.abort();},[api]);
  const download=async()=>{const signal=life.current?.signal;if(!signal||busy)return;setBusy(true);setError('');try{const blob=await api.download(file.id,signal);if(!signal.aborted)saveDownload(blob,file.name);}catch(e){if(!signal.aborted)setError(message(e));}finally{if(!signal.aborted)setBusy(false);}};
  return <div className="my-1 rounded-lg border border-slate-200 bg-white p-2 text-slate-800"><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>void download()} className="h-auto max-w-full whitespace-normal break-all"><Download className="h-4 w-4 shrink-0"/>{busy?'Downloading…':file.name} · {fileSize(file.size)}</Button>{error&&<p role="alert" className="mt-1 text-xs text-rose-700">{error}</p>}</div>;
}
/** Choose an existing clean, unshared upload. Upload from composer uses the same
 * real file API. The message send owns the actual sharing transaction. */
export function AttachmentPicker({value,onChange,disabled,onBusy}:{value:AttachmentView|null;onChange:(file:AttachmentView|null)=>void;disabled:boolean;onBusy:(busy:boolean)=>void}){
  const {api,key}=useFilesApi();return api?<Picker key={key} api={api} value={value} onChange={onChange} disabled={disabled} onBusy={onBusy}/>:null;
}
function Picker({api,value,onChange,disabled,onBusy}:{api:NonNullable<ReturnType<typeof useFilesApi>['api']>;value:AttachmentView|null;onChange:(file:AttachmentView|null)=>void;disabled:boolean;onBusy:(busy:boolean)=>void}){
  const [open,setOpen]=React.useState(false);const [busy,setBusy]=React.useState(false);const [error,setError]=React.useState('');const [items,setItems]=React.useState<readonly FileView[]>([]);const [cursor,setCursor]=React.useState<string|null>(null);const life=React.useRef<AbortController|null>(null);const ref=React.useRef(false);
  React.useEffect(()=>{const c=new AbortController();life.current=c;return()=>c.abort();},[api]);
  const action=async(fn:(signal:AbortSignal)=>Promise<void>)=>{const signal=life.current?.signal;if(!signal||ref.current||disabled)return;ref.current=true;setBusy(true);onBusy(true);setError('');try{await fn(signal);}catch(e){if(!signal.aborted)setError(message(e));}finally{ref.current=false;if(!signal.aborted){setBusy(false);onBusy(false);}}};
  const list=(more=false)=>action(async signal=>{const p=await api.list(more?cursor??undefined:undefined,signal);if(!signal.aborted){setItems(old=>more?[...old,...p.items]:p.items);setCursor(p.nextCursor);}});
  return <div className="space-y-2"><div className="flex flex-wrap items-center gap-2"><Button type="button" variant="outline" size="sm" disabled={disabled||busy} onClick={()=>{setOpen(!open);if(!open)void list();}}><Paperclip className="h-4 w-4"/> Attach file</Button>{value&&<span className="flex max-w-full items-center gap-2 rounded-lg bg-blue-50 px-2 py-1 text-xs text-blue-800"><span className="break-all">{value.name}</span><button type="button" disabled={disabled||busy} aria-label="Remove attachment" onClick={()=>onChange(null)}><X className="h-4 w-4"/></button></span>}</div>
  {open&&<div className="space-y-2 rounded-xl border border-blue-100 bg-blue-50/50 p-3"><label className="block text-xs font-semibold">Upload a new file (PDF, PNG, JPEG or TXT)<input type="file" accept=".pdf,.png,.jpg,.jpeg,.txt" disabled={disabled||busy} className="mt-1 block max-w-full text-xs" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)void action(async signal=>{const result=await api.upload(f,signal);if(!signal.aborted){if(result.status!=='ready')throw new Error('File is not ready to share');onChange(result);setOpen(false);}});}}/></label><p className="text-xs text-slate-600">Or select a clean, unshared upload. Sharing occurs only when you send the message.</p>{busy&&<p role="status" className="text-xs text-blue-700">Processing file request…</p>}<ul className="max-h-40 space-y-1 overflow-auto">{items.filter(f=>f.status==='ready'&&f.canDelete&&f.conversationId===null).map(f=><li key={f.id}><button type="button" disabled={disabled||busy} className="w-full break-all rounded bg-white p-2 text-left text-xs text-blue-800" onClick={()=>{onChange(f);setOpen(false);}}>{f.name} · {fileSize(f.size)}</button></li>)}</ul>{cursor&&<Button type="button" size="sm" variant="outline" disabled={busy||disabled} onClick={()=>void list(true)}>More files</Button>}</div>}{error&&<p role="alert" className="text-xs text-rose-700">{error}</p>}</div>;
}
