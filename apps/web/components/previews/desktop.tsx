'use client';

import { useEffect, useState } from 'react';
import { Monitor, Bell, ShieldCheck, PanelTop, RefreshCw, Link2, Download, ArrowRight } from 'lucide-react';
import { Button, Panel, PreviewHeading, PreviewBadge, PreviewNotice } from './common';

const capabilities = [
  { icon: PanelTop, title: 'System tray', detail: 'Open and minimize the workspace from the system tray.' },
  { icon: Bell, title: 'Native notifications', detail: 'Receive operating-system alerts with safe message previews.' },
  { icon: Link2, title: 'Deep links', detail: 'Open an authorized conversation directly from an alert.' },
  { icon: RefreshCw, title: 'Secure updates', detail: 'Deliver reviewed and signed desktop application releases.' },
  { icon: ShieldCheck, title: 'Managed device access', detail: 'Enforce organization-controlled device and session policies.' },
  { icon: Monitor, title: 'Native media controls', detail: 'Support desktop-specific meeting and screen-share integration.' },
];

function readEnvironment() {
  const bridge = (window as Window & { electronAPI?: unknown }).electronAPI;
  // Only a capability hint. The bridge may be absent or a stub; never invoke it.
  return bridge && typeof bridge === 'object' ? 'Desktop bridge exposed · native capabilities unverified' : 'Browser view · desktop bridge not detected';
}

export function DesktopPreview({ onMessages }: { onMessages: () => void }) {
  const [environment, setEnvironment] = useState('Checking environment…');
  const check = () => setEnvironment(readEnvironment());
  useEffect(() => { setEnvironment(readEnvironment()); }, []);
  return <div className="space-y-5"><PreviewHeading title="MotionexAI for desktop" detail="A dedicated desktop experience for organization-controlled collaboration."/>
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-900 p-6 text-white sm:p-10"><span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-white/15 bg-white/10"><Monitor className="h-7 w-7"/></span><h2 className="mt-5 text-2xl font-semibold tracking-tight">Your workspace, one click away.</h2><p className="mt-2 max-w-xl text-sm leading-6 text-blue-100">Explore the planned Windows desktop experience. The Electron shell belongs to the broader roadmap; distribution is deferred from the current web pilot.</p><span aria-live="polite" className="mt-5 inline-flex rounded-full border border-white/20 bg-white/10 px-3 py-2 text-xs">{environment}</span><div className="mt-5 flex flex-wrap gap-2"><button type="button" onClick={check} className="rounded-xl border border-white/25 px-4 py-2 text-xs font-semibold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300">Recheck environment</button><button type="button" disabled className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-4 py-2 text-xs font-semibold opacity-50"><Download className="h-4 w-4"/>Installer · Coming soon</button></div></div>
      <div className="grid gap-px bg-slate-100 sm:grid-cols-2">{capabilities.map(c => <div key={c.title} className="flex items-start gap-3 bg-white p-5"><span className="rounded-xl bg-blue-50 p-2.5 text-blue-600"><c.icon className="h-5 w-5"/></span><div className="min-w-0 flex-1"><h3 className="text-sm font-semibold">{c.title}</h3><p className="mt-1 text-xs leading-5 text-slate-500">{c.detail}</p><div className="mt-2"><PreviewBadge>Coming soon</PreviewBadge></div></div></div>)}</div></section>
    <PreviewNotice>Detecting a bridge does not establish that tray, notifications, installers or native security controls work. This screen does not invoke native APIs.</PreviewNotice><Panel title="Continue in the web pilot" detail="Your existing authenticated messaging experience remains available."><Button type="button" onClick={onMessages}>Open messages <ArrowRight className="h-4 w-4"/></Button></Panel>
  </div>;
}
