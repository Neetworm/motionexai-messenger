'use client';
import { useEffect,useRef,useState } from 'react';
import { ManagedMediaRoom,RoomEvent,Track,type Room,type MediaParticipant } from '@motionexai/meeting-client';
import type { MeetingGrant, MemberProfile } from '@motionexai/contracts';
import { Button, Failure } from '@/components/organization/common';
import type { MeetingsApi } from '@/lib/meetings-api';

type Media = NonNullable<ReturnType<MediaParticipant['getTrackPublication']>>['track'];
function TrackElement({track,video,muted}:{track:NonNullable<Media>;video:boolean;muted:boolean}){
 const el=useRef<HTMLMediaElement|null>(null);
 useEffect(()=>{const node=el.current;if(!node)return;track.attach(node);return()=>{track.detach(node);node.srcObject=null;};},[track]);
 return video?<video ref={n=>{el.current=n;}} autoPlay playsInline muted={muted} className="h-full w-full object-contain"/>:<audio ref={n=>{el.current=n;}} autoPlay/>;
}
function Tile({p,local,members}:{p:MediaParticipant;local:boolean;members:readonly MemberProfile[]}){
 const name=members.find(x=>x.membershipId===p.identity)?.displayName??'Meeting participant';
 const camera=p.getTrackPublication(Track.Source.Camera),screen=p.getTrackPublication(Track.Source.ScreenShare),mic=p.getTrackPublication(Track.Source.Microphone);
 return <div className="overflow-hidden rounded-xl border border-slate-700 bg-slate-800 text-white"><div className="flex aspect-video items-center justify-center bg-slate-900">{camera?.track&&!camera.isMuted?<TrackElement track={camera.track} video muted/>:<span className="rounded-full bg-blue-700 px-5 py-4 text-lg font-semibold">{name.slice(0,2).toUpperCase()}</span>}</div>{screen?.track&&!screen.isMuted&&<div className="aspect-video bg-slate-950"><TrackElement track={screen.track} video muted/></div>}{!local&&mic?.track&&!mic.isMuted&&<TrackElement track={mic.track} video={false} muted={false}/>}<div className="p-3 text-sm">{name}{local?' · You':''}<span className="ml-2 text-xs text-slate-300">{mic?.track&&!mic.isMuted?'Mic on':'Mic off'}</span></div></div>;
}
export function MediaRoom({api,grant,members,onLeft}:{api:MeetingsApi;grant:MeetingGrant;members:readonly MemberProfile[];onLeft:(reason?:string)=>void}){
 const manager=useRef<ManagedMediaRoom|null>(null);const callback=useRef(onLeft);callback.current=onLeft;
 const [room,setRoom]=useState<Room|null>(null),[state,setState]=useState('connecting'),[error,setError]=useState(''),[,render]=useState(0),[busy,setBusy]=useState(false),[devices,setDevices]=useState<MediaDeviceInfo[]>([]),[mic,setMic]=useState(''),[camera,setCamera]=useState('');
 useEffect(()=>{
   const m=new ManagedMediaRoom();manager.current=m;let alive=true;let heartbeatBusy=false;let deadline=Date.now()+23000;const abort=new AbortController();
   const finish=(reason?:string)=>{if(!alive)return;alive=false;abort.abort();void m.close().catch(()=>undefined);void api.leave(grant.meetingId,grant.leaseId).catch(()=>undefined);callback.current(reason);};
   const update=()=>{if(alive){setState(m.room.state);render(n=>n+1);}};
   const events=[RoomEvent.ConnectionStateChanged,RoomEvent.ParticipantConnected,RoomEvent.ParticipantDisconnected,RoomEvent.TrackSubscribed,RoomEvent.TrackUnsubscribed,RoomEvent.LocalTrackPublished,RoomEvent.LocalTrackUnpublished,RoomEvent.TrackMuted,RoomEvent.TrackUnmuted,RoomEvent.AudioPlaybackStatusChanged] as const;
   // Event callback ignores event-specific payloads and reads the actual room.
   for(const e of events)m.room.on(e,update);
   m.room.on(RoomEvent.Disconnected,()=>finish('Media disconnected. Rejoin if the meeting is still available.'));
   let started=false;
   const start=setTimeout(()=>{started=true;void m.connect(grant.url,grant.token).then(()=>{if(alive){setRoom(m.room);update();void navigator.mediaDevices?.enumerateDevices().then(x=>{if(alive)setDevices(x);}).catch(()=>undefined);}}).catch(()=>finish('Unable to connect to LiveKit. Check local media services.'));},0);
   const pulse=async()=>{if(!alive||heartbeatBusy)return;heartbeatBusy=true;const sent=Date.now();try{const r=await api.heartbeat(grant.meetingId,grant.leaseId,abort.signal);if(alive){if(!r.ok||Date.now()-sent>=23000)finish('Meeting authorization expired.');else deadline=sent+23000;}}catch{finish('Meeting authorization lost or service unavailable. Rejoin after verifying access.');}finally{heartbeatBusy=false;}};
   const timer=setInterval(()=>void pulse(),7000),watch=setInterval(()=>{if(Date.now()>=deadline)finish('Meeting authorization timed out.');},1000);
   // The initial zero-delay connect avoids React StrictMode’s simulated
   // setup/cleanup consuming a real server lease before mount.
   return()=>{alive=false;abort.abort();clearTimeout(start);clearInterval(timer);clearInterval(watch);manager.current=null;for(const e of events)m.room.off(e,update);void m.close().catch(()=>undefined);if(started)void api.leave(grant.meetingId,grant.leaseId).catch(()=>undefined);};
 },[api,grant]);
 const toggle=async(source:Track.Source,id?:string)=>{const m=manager.current;if(!m||busy)return;setBusy(true);setError('');try{await m.toggle(source,id);if(manager.current===m){render(n=>n+1);const ds=await navigator.mediaDevices?.enumerateDevices();if(manager.current===m&&ds)setDevices(ds);}}catch{if(manager.current===m)setError('Media permission denied, device unavailable, or capture was cancelled.');}finally{if(manager.current===m)setBusy(false);}};
 const select=async(kind:'audioinput'|'videoinput',id:string)=>{if(kind==='audioinput')setMic(id);else setCamera(id);const m=manager.current;if(m?.enabled(kind==='audioinput'?Track.Source.Microphone:Track.Source.Camera)){setError('Turn the active device off, select a device, then turn it on again.');}};
 return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-2"><p role="status" className="text-sm font-semibold text-blue-700">Media: {state}</p><Button type="button" variant="outline" onClick={()=>onLeft()}>Leave media</Button></div>{error&&<Failure message={error}/>}<div className="grid gap-3 sm:grid-cols-2">{room&&<Tile key="self" p={room.localParticipant} local members={members}/ >}{room&&Array.from(room.remoteParticipants.values()).map(p=><Tile key={p.sid} p={p} local={false} members={members}/>)}</div><div className="flex flex-wrap gap-2"><Button type="button" disabled={busy||state!=='connected'} onClick={()=>void toggle(Track.Source.Microphone,mic)}>{manager.current?.enabled(Track.Source.Microphone)?'Mute mic':'Enable mic'}</Button><Button type="button" disabled={busy||state!=='connected'} onClick={()=>void toggle(Track.Source.Camera,camera)}>{manager.current?.enabled(Track.Source.Camera)?'Stop camera':'Enable camera'}</Button><Button type="button" disabled={busy||state!=='connected'} variant="outline" onClick={()=>void toggle(Track.Source.ScreenShare)}>{manager.current?.enabled(Track.Source.ScreenShare)?'Stop sharing':'Share screen'}</Button>{room&&!room.canPlaybackAudio&&<Button type="button" onClick={()=>void room.startAudio().catch(()=>setError('Browser blocked audio playback.'))}>Enable speaker playback</Button>}</div><div className="grid gap-2 sm:grid-cols-2">{(['audioinput','videoinput'] as const).map(kind=><label key={kind} className="text-xs text-slate-600">{kind==='audioinput'?'Microphone':'Camera'}<select className="mt-1 w-full rounded-lg border p-2" value={kind==='audioinput'?mic:camera} onChange={e=>void select(kind,e.target.value)}><option value="">Default device</option>{devices.filter(d=>d.kind===kind&&d.deviceId).map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||`Device ${i+1}`}</option>)}</select></label>)}</div><p className="text-xs text-slate-500">Camera and microphone start disabled. Screen sharing requires your explicit selection.</p></section>;
}
