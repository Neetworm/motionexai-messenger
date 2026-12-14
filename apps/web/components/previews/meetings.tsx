'use client';

import { useState } from 'react';
import { Video, VideoOff, Mic, MicOff, MonitorUp, PhoneOff, CalendarDays, Users, ShieldCheck } from 'lucide-react';
import { Button, Input, Panel, PreviewHeading, PreviewBadge, PreviewNotice } from './common';

// Deliberately only a control rehearsal: never captures media or joins a room.
export function MeetingsPreview() {
  const [title, setTitle] = useState('');
  const [rehearsing, setRehearsing] = useState(false);
  const [mic, setMic] = useState(false);
  const [camera, setCamera] = useState(false);
  const [sharing, setSharing] = useState(false);
  const end = () => { setRehearsing(false); setMic(false); setCamera(false); setSharing(false); };
  const control = 'flex min-w-[66px] flex-col items-center gap-1.5 rounded-xl border border-white/15 px-3 py-3 text-[11px] font-medium text-white transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 disabled:opacity-40';
  return <div className="space-y-5">
    <PreviewHeading title="Meetings & calls" detail="Explore the meeting setup and call controls before media services are connected."/>
    <PreviewNotice><strong>Local control rehearsal only.</strong> No meeting is created, no participant is connected, and no microphone, camera or screen is captured.</PreviewNotice>
    <div className="grid gap-5 lg:grid-cols-[1.35fr_.8fr]">
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-900 p-5 text-white sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-widest">Meeting room preview</span><span className="text-xs text-blue-200">{rehearsing ? 'Rehearsal mode' : 'Not connected'}</span></div>
          <div className="py-12 text-center sm:py-16"><div className="mx-auto flex h-20 w-20 items-center justify-center rounded-3xl border border-white/15 bg-white/10"><Video className="h-9 w-9"/></div><h2 className="mt-5 break-words text-xl font-semibold">{title.trim() || 'Your meeting room'}</h2><p className="mt-2 text-sm text-blue-200">{rehearsing ? 'Try the controls below. Changes affect this preview only.' : 'Start a rehearsal to explore the call interface.'}</p></div>
          <div className="flex flex-wrap justify-center gap-2 border-t border-white/10 pt-4">
            <button type="button" disabled={!rehearsing} aria-pressed={mic} aria-label="Microphone preview" onClick={() => setMic(v => !v)} className={`${control} ${mic ? 'bg-blue-500/30' : 'bg-white/5'}`}>{mic ? <Mic className="h-5 w-5"/> : <MicOff className="h-5 w-5"/>}{mic ? 'Mic on' : 'Mic off'}</button>
            <button type="button" disabled={!rehearsing} aria-pressed={camera} aria-label="Camera preview" onClick={() => setCamera(v => !v)} className={`${control} ${camera ? 'bg-blue-500/30' : 'bg-white/5'}`}>{camera ? <Video className="h-5 w-5"/> : <VideoOff className="h-5 w-5"/>}{camera ? 'Camera on' : 'Camera off'}</button>
            <button type="button" disabled={!rehearsing} aria-pressed={sharing} aria-label="Screen share preview" onClick={() => setSharing(v => !v)} className={`${control} ${sharing ? 'bg-blue-500/30' : 'bg-white/5'}`}><MonitorUp className="h-5 w-5"/>{sharing ? 'Share on' : 'Share off'}</button>
            <button type="button" disabled={!rehearsing} onClick={end} className={`${control} bg-rose-600 hover:bg-rose-500`}><PhoneOff className="h-5 w-5"/>End preview</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 p-4 text-xs text-slate-500"><ShieldCheck className="h-4 w-4 text-blue-600"/>Media capture and transmission are disabled in this preview.</div>
      </section>
      <div className="space-y-5">
        <Panel title="Meeting setup" detail="Configure a local room label and explore the control bar."><label className="block space-y-2 text-sm font-medium">Meeting title<Input value={title} maxLength={100} placeholder="Enter a meeting title" onChange={e => setTitle(e.target.value)}/></label><Button type="button" className="w-full" disabled={rehearsing} onClick={() => setRehearsing(true)}><Video className="h-4 w-4"/>Start control rehearsal</Button><Button type="button" variant="outline" className="h-auto min-h-10 w-full whitespace-normal" disabled><CalendarDays className="h-4 w-4"/>Schedule meeting · Coming soon</Button></Panel>
        <Panel title="Participants" detail="Authorized participant list"><div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center"><Users className="mx-auto h-7 w-7 text-slate-400"/><p className="mt-3 text-sm font-medium text-slate-700">Participant service not connected</p><p className="mt-1 text-xs text-slate-500">No participant or availability data is simulated.</p></div><PreviewBadge>LiveKit integration · Coming soon</PreviewBadge></Panel>
      </div>
    </div>
  </div>;
}
