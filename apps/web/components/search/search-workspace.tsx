'use client';
import * as React from 'react';
import { Search, Users, Building2, Network, Hash, MessageSquare, FileText, ChevronRight } from 'lucide-react';
import type { SearchCategory, SearchResult } from '@motionexai/contracts';
import { useAuth } from '@/lib/auth-provider';
import { SearchApi } from '@/lib/search-api';
import { destinationFor } from '@/lib/search-navigation';
import { Button, Input, Panel } from '@/components/organization/common';
import { AttachmentDownload } from '@/components/files/file-actions';
const categories:readonly {id:SearchCategory;label:string}[]=[{id:'all',label:'All'},{id:'message',label:'Messages'},{id:'file',label:'Files'},{id:'employee',label:'People'},{id:'department',label:'Departments'},{id:'team',label:'Teams'},{id:'channel',label:'Channels'}];
const icons={message:MessageSquare,file:FileText,employee:Users,department:Building2,team:Network,channel:Hash};
const label={message:'Message',file:'File',employee:'Employee',department:'Department',team:'Team',channel:'Channel'};
interface Props{
  selfMembershipId:string;
  onNavigate:(page:'directory'|'files')=>void;
  onConversation:(id:string)=>void;
  onEmployee:(id:string)=>void;
  onChannel:(id:string)=>void;
  onStructure:(page:'departments'|'teams',id:string)=>void;
}
export function SearchWorkspace(props:Props){
  const auth=useAuth();const user=auth.identity?.userId;const tenant=auth.activeWorkspace?.tenantId;const active=auth.status==='authenticated'&&!!user&&!!tenant;
  const api=React.useMemo(()=>active&&user&&tenant?new SearchApi(auth.runSessionRequest,user,tenant):null,[active,user,tenant,auth.runSessionRequest]);
  if(!api)return null;
  return <SearchPanel key={`${user}:${tenant}:${auth.activeWorkspace?.role}:${props.selfMembershipId}`} api={api} {...props}/>;
}
function SearchPanel({api,selfMembershipId,onNavigate,onConversation,onEmployee,onChannel,onStructure}:Props&{api:SearchApi}){
  const [query,setQuery]=React.useState('');const [category,setCategory]=React.useState<SearchCategory>('all');
  const [items,setItems]=React.useState<readonly SearchResult[]>([]);const [cursor,setCursor]=React.useState<string|null>(null);const [page,setPage]=React.useState(1);
  const [busy,setBusy]=React.useState(false);const [loaded,setLoaded]=React.useState(false);const [error,setError]=React.useState('');
  const current=React.useRef<AbortController|null>(null);
  React.useEffect(()=>()=>current.current?.abort(),[api]);
  const reset=()=>{current.current?.abort();current.current=null;setItems([]);setCursor(null);setPage(1);setBusy(false);setLoaded(false);setError('');};
  const search=async(next=false,selectedCategory:SearchCategory=category)=>{
    const value=query.trim();if(!value){reset();return;}if(next&&!cursor)return;
    current.current?.abort();const request=new AbortController();current.current=request;setBusy(true);setError('');setItems([]);setLoaded(false);
    try{
      const result=await api.search({query:value,category:selectedCategory,limit:30,...(next&&cursor?{cursor}: {})},request.signal);
      if(request.signal.aborted||current.current!==request)return;
      setItems(result.items);setCursor(result.nextCursor);setPage(old=>next?old+1:1);setLoaded(true);
    }catch(e){if(!request.signal.aborted&&current.current===request){setError(e instanceof Error?e.message:'Search failed');setCursor(null);setPage(1);}}
    finally{if(!request.signal.aborted&&current.current===request)setBusy(false);}
  };
  const open=(hit:SearchResult)=>{
    const d=destinationFor(hit);
    switch(d.page){
      case 'messages':onConversation(d.conversationId);break;
      case 'files':onNavigate('files');break;
      case 'directory':onNavigate('directory');break;
      case 'channels':onChannel(d.channelId);break;
      case 'departments':case 'teams':onStructure(d.page,d.id);break;
    }
  };
  return <section className="space-y-5"><header><p className="text-[10px] font-bold uppercase tracking-[.2em] text-blue-600">Workspace · Secure collaboration</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Global search</h1><p className="mt-1 text-sm text-slate-500">Find messages, files, people and organizational resources you are authorized to access.</p></header>
  <form onSubmit={e=>{e.preventDefault();void search();}} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"><div className="flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50/40 p-3"><Search className="h-5 w-5 shrink-0 text-blue-600"/><Input className="min-w-0 flex-1 border-0 bg-transparent shadow-none" aria-label="Search workspace" placeholder="Search authorized workspace content…" value={query} maxLength={200} onChange={e=>{reset();setQuery(e.target.value);}}/><Button type="submit" disabled={busy||!query.trim()}>Search</Button>{query&&<Button type="button" variant="outline" onClick={()=>{reset();setQuery('');}}>Clear</Button>}</div><div className="mt-4 flex flex-wrap gap-1" role="group" aria-label="Resource categories">{categories.map(c=><button key={c.id} type="button" aria-pressed={category===c.id} className={`rounded-lg px-3 py-2 text-xs font-semibold focus-visible:ring-2 focus-visible:ring-blue-500 ${category===c.id?'bg-blue-50 text-blue-700':'text-slate-600 hover:bg-slate-50'}`} onClick={()=>{if(c.id!==category){reset();setCategory(c.id);if(query.trim())void search(false,c.id);}}}>{c.label}</button>)}</div><p className="mt-3 text-xs text-slate-500">Full-text word search. Select a category and submit to search current server-authorized records.</p></form>
  {error&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
  <Panel title="Search results" detail="Permissions are checked again whenever a destination is opened"><div aria-live="polite" className="text-xs text-slate-500">{busy?'Searching authorized records…':loaded?`Page ${page} · ${items.length} result${items.length===1?'':'s'}${cursor?' · More available':''}`:'Enter a query and select Search.'}</div>
  {loaded&&items.length===0&&<div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">No matching authorized records.</div>}
  <ul className="divide-y divide-slate-100">{items.map(hit=>{const Icon=icons[hit.kind];return <li key={`${hit.kind}:${hit.id}`} className="flex flex-wrap items-start gap-3 py-4"><span className="rounded-xl bg-blue-50 p-2.5 text-blue-600"><Icon className="h-4 w-4"/></span><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-blue-700">{label[hit.kind]}</p><p className="break-words text-sm font-semibold">{hit.title}</p>{hit.summary&&<p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-600">{hit.summary}</p>}{hit.kind==='message'&&<p className="mt-1 text-xs text-slate-400">Message sequence {hit.sequence} · Older messages may require Load older messages.</p>}{hit.kind==='file'&&<AttachmentDownload file={hit.file}/>}</div><div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={()=>open(hit)}>Open {hit.kind==='message'||hit.kind==='file'&&hit.conversationId?'conversation':hit.kind==='file'?'files':hit.kind==='employee'?'directory':label[hit.kind].toLowerCase()}<ChevronRight className="h-4 w-4"/></Button>{hit.kind==='employee'&&hit.id!==selfMembershipId&&<Button type="button" size="sm" onClick={()=>onEmployee(hit.id)}>Message</Button>}</div></li>;})}</ul>
  {loaded&&<div className="flex gap-2">{page>1&&<Button type="button" variant="outline" disabled={busy} onClick={()=>void search()}>First page</Button>}{cursor&&<Button type="button" disabled={busy} onClick={()=>void search(true)}>Next page</Button>}</div>}</Panel></section>;
}
