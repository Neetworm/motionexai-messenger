'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import {ShieldCheck,Monitor,RefreshCw} from 'lucide-react';
import {ApiClientError,type AccessPolicyResponse,type AccessSessionView} from '@motionexai/contracts';
import {useAuth} from '@/lib/auth-provider';
import {AccessApi} from '@/lib/access-api';
import {Button,Panel,Failure,Loading,Empty,areaClass} from '@/components/organization/common';
const date=(v:string|null)=>v?new Date(v).toLocaleString():'Not observed';
const message=(e:unknown)=>e instanceof Error?e.message:'Request failed. Refresh and retry.';
export function AccessWorkspace(){
 const {identity,activeWorkspace,runSessionRequest}=useAuth();
 const api=useMemo(()=>identity&&activeWorkspace?new AccessApi(runSessionRequest,identity.userId,activeWorkspace.tenantId):null,[identity?.userId,activeWorkspace?.tenantId,runSessionRequest]);
 const [policy,setPolicy]=useState<AccessPolicyResponse|null>(null),[items,setItems]=useState<AccessSessionView[]>([]),[cursor,setCursor]=useState<string|null>(null);
 const [enabled,setEnabled]=useState(false),[ranges,setRanges]=useState(''),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[loaded,setLoaded]=useState(false);
 const controller=useRef<AbortController|null>(null),inFlight=useRef(false);
 function hydrate(p:AccessPolicyResponse){setPolicy(p);setEnabled(p.policy.enabled);setRanges(p.policy.cidrs?.join('\n')??'');setConfirm(false);}
 async function perform(work:(api:AccessApi,signal:AbortSignal)=>Promise<void>){const c=controller.current;if(!api||!c||c.signal.aborted||inFlight.current)return;inFlight.current=true;setBusy(true);setError('');setNotice('');try{await work(api,c.signal);}catch(e){if(!c.signal.aborted){setError(message(e));if(e instanceof ApiClientError&&[401,403,404].includes(e.status)){setPolicy(null);setItems([]);setCursor(null);setLoaded(false);}}}finally{if(!c.signal.aborted){inFlight.current=false;setBusy(false);}}}
 function load(){return perform(async(a,signal)=>{setPolicy(null);setItems([]);setCursor(null);setLoaded(false);const p=await a.policy(signal);const page=await a.sessions(undefined,signal);if(signal.aborted)return;hydrate(p);setItems(page.items);setCursor(page.nextCursor);setLoaded(true);});}
 useEffect(()=>{const c=new AbortController();controller.current=c;inFlight.current=false;setBusy(false);setPolicy(null);setItems([]);setCursor(null);setLoaded(false);void load();return()=>c.abort();},[api]);
 if(!api)return <Empty>Choose an authenticated workspace.</Empty>;
 return <div className="space-y-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-blue-600">Workspace · Security</p><h2 className="mt-1 text-xl font-semibold">Network access & sessions</h2></div><Button variant="outline" disabled={busy} onClick={()=>void load()}><RefreshCw className="h-4 w-4"/>Refresh</Button></div>
 {error&&<Failure message={error} retry={()=>void load()}/>} {notice&&<p role="status" className="rounded-lg bg-blue-50 p-3 text-sm text-blue-800">{notice}</p>} {!loaded&&busy&&<Loading/>}
 {policy&&<Panel title="Organization network policy" detail="Access is checked against the address observed by the API, not a browser device fingerprint.">
 <div className="flex items-center gap-2 text-sm"><ShieldCheck className="h-4 w-4 text-blue-600"/><strong>{policy.policy.enabled?'Allowlist enforced':'No network allowlist enabled'}</strong></div><p className="break-all text-sm text-slate-600">Current verified address: {policy.observedClientIp??'Unresolved'}</p>
 {policy.policy.canEdit?<form className="space-y-3" onSubmit={e=>{e.preventDefault();void perform(async(a,signal)=>{const p=await a.update({enabled,cidrs:ranges.split(/\n/).map(x=>x.trim()).filter(Boolean),expectedVersion:policy.policy.version,confirm},signal);if(signal.aborted)return;hydrate(p);setNotice('Network policy saved. Access will be rechecked on subsequent requests and realtime activity.');});}}>
 <label className="flex gap-2 text-sm"><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>{setEnabled(e.target.checked);setConfirm(false);}}/>Restrict workspace access to the following IP addresses or CIDR ranges</label>
 <label className="block space-y-1 text-sm">One IPv4 or IPv6 address / CIDR per line<textarea className={areaClass} value={ranges} onChange={e=>{setRanges(e.target.value);setConfirm(false);}} rows={5} maxLength={4096} disabled={busy} placeholder="Enter verified network addresses"/></label>
 <p className="text-xs text-slate-600">Your current address must be included. Consider changing public IPs, VPNs, mobile networks and the approved operator recovery procedure before enabling a restrictive policy.</p>
 {enabled&&<label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/>I verified the current address, approved network ranges and recovery procedure.</label>}
 <Button type="submit" disabled={busy||(enabled&&(!confirm||!policy.observedClientIp))}>Save network policy</Button></form>:<p className="text-sm text-slate-600">Only workspace owners can change the allowlist or inspect its ranges.</p>}
 </Panel>}
 {loaded&&<Panel title="Active application sessions" detail="Unexpired, non-revoked sessions currently bound to this workspace. Device labels and user agents are informational, not proof of physical device identity.">
 {!items.length&&<Empty>No authorized active sessions found.</Empty>}
 {items.map(s=><div key={s.sessionId} className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm"><div className="flex flex-wrap items-center gap-2"><Monitor className="h-4 w-4 text-blue-600"/><strong>{s.displayName}</strong><span className="capitalize text-xs text-slate-500">{s.role} · {s.membershipStatus}</span>{s.current&&<span className="rounded bg-blue-50 px-2 py-1 text-xs text-blue-700">Current session</span>}</div><p className="break-all text-xs text-slate-600">Last verified IP: {s.lastClientIp??'Not observed'} · Last seen: {date(s.lastSeenAt)}</p><p className="break-all text-xs text-slate-600">Client-reported user agent: {s.userAgent??'Unavailable'}</p><p className="text-xs text-slate-500">Issued {date(s.createdAt)} · Expires {date(s.expiresAt)}</p>
 {s.canRevoke&&<Button type="button" variant="outline" size="sm" disabled={busy} onClick={()=>{if(!window.confirm('Revoke this application session? A fresh sign-in may still be possible from an allowed network.'))return;void perform(async(a,signal)=>{await a.revoke(s.sessionId,signal);if(signal.aborted)return;setItems(old=>old.filter(x=>x.sessionId!==s.sessionId));setNotice('Application session revoked.');});}}>Revoke session</Button>}</div>)}
 {cursor&&<Button variant="outline" disabled={busy} onClick={()=>void perform(async(a,signal)=>{const page=await a.sessions(cursor,signal);if(signal.aborted)return;setItems(old=>[...old,...page.items.filter(x=>!old.some(s=>s.sessionId===x.sessionId))]);setCursor(page.nextCursor);})}>Load more</Button>}
 <p className="text-xs text-slate-600">To revoke your current session, sign out. Revocation does not disable the user's Keycloak account or permanently block a physical device.</p></Panel>}
 </div>;
}
