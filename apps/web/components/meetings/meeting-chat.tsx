'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import {ApiClientError,type MeetingView,type MemberProfile,type MessageView} from '@motionexai/contracts';
import { Button, Empty, Failure, Panel, areaClass } from '@/components/organization/common';
import {useAuth} from '@/lib/auth-provider';
import {MessagingApi} from '@/lib/messaging/api';
import {advanceCursor,mergeMessages,newPending,reconcilePending,type PendingMessage} from '@/lib/messaging/model';
import {errorMessage} from '@/lib/workspace-api';
/** Same durable message REST API, sequence ordering, idempotency and receipt
 * cursor semantics as F-02. Polling is intentional; no new chat transport. */
export function MeetingChat({meeting,self,members}:{meeting:MeetingView;self:MemberProfile;members:readonly MemberProfile[]}){
 const auth=useAuth();const id=meeting.conversationId;
 const api=useMemo(()=>new MessagingApi(auth.runSessionRequest,self.userId,self.tenantId),[auth.runSessionRequest,self.userId,self.tenantId]);
 const life=useRef<AbortController|null>(null), rows=useRef<MessageView[]>([]),cursor=useRef('0'),initialized=useRef(false),pendingRef=useRef<PendingMessage[]>([]),working=useRef(false);
 const [messages,setMessages]=useState<MessageView[]>([]),[pending,setPending]=useState<PendingMessage[]>([]),[draft,setDraft]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[older,setOlder]=useState(false),[ready,setReady]=useState(false);
 const apply=(page:readonly MessageView[])=>{rows.current=mergeMessages(id,rows.current,page);setMessages(rows.current);pendingRef.current=reconcilePending(pendingRef.current,rows.current,self.membershipId);setPending(pendingRef.current);};
 const clear=(e:unknown)=>{rows.current=[];cursor.current='0';initialized.current=false;setReady(false);setMessages([]);setOlder(false);if(e instanceof ApiClientError&&[401,403,404].includes(e.status)){pendingRef.current=[];setPending([]);setDraft('');}setError(errorMessage(e));};
 useEffect(()=>{
  const controller=new AbortController();life.current=controller;let running=false;
  const poll=async()=>{if(running||controller.signal.aborted)return;running=true;
   try{if(!initialized.current){const page=await api.history(id,undefined,controller.signal);if(controller.signal.aborted)return;apply(page);cursor.current=rows.current.at(-1)?.sequence??'0';initialized.current=true;setOlder(page.length===50);}
    for(let i=0;i<10;i++){const batch=await api.sync(id,cursor.current,controller.signal);if(controller.signal.aborted)return;const next=advanceCursor(id,cursor.current,batch.items,batch.highWaterSequence);apply(batch.items);cursor.current=next.cursor;if(next.caughtUp)break;}
    if(controller.signal.aborted)return;setReady(true);setError('');
    if(cursor.current!=='0')await api.receipt(id,{state:'delivered',sequence:cursor.current},async()=>null,controller.signal);
   }catch(e){if(!controller.signal.aborted)clear(e);}finally{running=false;}};
  void poll();const timer=setInterval(()=>void poll(),3500);return()=>{controller.abort();clearInterval(timer);};
 // Component keyed by conversation and identity, API stable for same workspace.
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[api,id]);
 const action=async(fn:(signal:AbortSignal)=>Promise<void>)=>{const controller=life.current;if(!controller||controller.signal.aborted||working.current)return;working.current=true;setBusy(true);try{await fn(controller.signal);}catch(e){if(!controller.signal.aborted)clear(e);}finally{working.current=false;if(!controller.signal.aborted)setBusy(false);}};
 const send=(p:PendingMessage)=>void action(async signal=>{pendingRef.current=[{...p,status:'sending'}];setPending(pendingRef.current);try{const m=await api.send(id,{clientMessageId:p.clientMessageId,content:p.content},signal);if(!signal.aborted){apply([m]);setError('');}}catch(e){if(!signal.aborted){pendingRef.current=[{...p,status:'failed'}];setPending(pendingRef.current);throw e;}}});
 return <Panel title="Meeting chat" detail="Persistent participant-only history · synchronized with the messaging API">{error&&<Failure message={error}/>}<div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" disabled={!ready||busy||!older} onClick={()=>void action(async signal=>{const page=await api.history(id,rows.current[0]?.sequence,signal);if(!signal.aborted){apply(page);setOlder(page.length===50);}})}>Older messages</Button><Button type="button" size="sm" variant="outline" disabled={!ready||busy||cursor.current==='0'} onClick={()=>void action(async signal=>{await api.receipt(id,{state:'read',sequence:cursor.current},async()=>null,signal);})}>Mark read</Button></div><div className="max-h-80 space-y-3 overflow-y-auto">{!messages.length&&<Empty>{ready?'No messages yet.':'Loading authorized message history…'}</Empty>}{messages.map(m=><div key={m.id} className="rounded-xl bg-slate-50 p-3"><div className="flex justify-between gap-2 text-xs text-slate-500"><span>{members.find(p=>p.membershipId===m.senderMembershipId)?.displayName??'Employee'}</span><time>{new Date(m.createdAt).toLocaleString()}</time></div><p className="mt-1 whitespace-pre-wrap break-words text-sm">{m.content}</p></div>)}</div>{pending.map(p=><div key={p.clientMessageId} className="rounded-lg bg-blue-50 p-3 text-sm"><p className="break-words">{p.content}</p><p className="text-xs text-slate-500">{p.status==='sending'?'Sending…':'Not confirmed'}</p>{p.status==='failed'&&meeting.status==='active'&&<Button type="button" size="sm" disabled={busy||!ready} onClick={()=>send(p)}>Retry same message</Button>}</div>)}{meeting.status==='active'?<form onSubmit={e=>{e.preventDefault();if(busy||!ready||pendingRef.current.length)return;try{const p=newPending(id,draft);setDraft('');send(p);}catch(e){setError(errorMessage(e));}}}><textarea aria-label="Meeting message" className={areaClass} value={draft} maxLength={10000} onChange={e=>setDraft(e.target.value)}/><Button type="submit" disabled={!ready||busy||!draft.trim()||pending.length>0}>Send message</Button></form>:<p className="text-xs text-slate-500">Meeting ended. History is read-only.</p>}</Panel>;
}
