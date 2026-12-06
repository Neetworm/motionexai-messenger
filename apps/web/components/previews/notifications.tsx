'use client';

import { useEffect, useState } from 'react';
import { Bell, BellRing, CheckCheck, MessageSquare, Video, ShieldCheck } from 'lucide-react';
import { Button, Panel, PreviewHeading, PreviewNotice, PreviewBadge, ChoiceBar } from './common';

const filters = [{ id: 'all', label: 'All' }, { id: 'mentions', label: 'Mentions' }, { id: 'meetings', label: 'Meetings' }, { id: 'system', label: 'System' }] as const;
function readPermission() {
  return typeof Notification === 'undefined' ? 'Not supported' : Notification.permission === 'granted' ? 'Granted' : Notification.permission === 'denied' ? 'Denied' : 'Not requested';
}

export function NotificationsPreview({ onSettings }: { onSettings: () => void }) {
  const [filter, setFilter] = useState<(typeof filters)[number]['id']>('all');
  const [permission, setPermission] = useState('Checking browser…');
  const checkPermission = () => setPermission(readPermission());
  useEffect(() => { setPermission(readPermission()); }, []);
  return <div className="space-y-5">
    <PreviewHeading title="Notification center" detail="A dedicated inbox for communication alerts, mentions and important updates."/>
    <PreviewNotice>Notification delivery, unread notification totals and read acknowledgements are not connected. No live notification history is displayed.</PreviewNotice>
    <div className="grid gap-5 lg:grid-cols-[1.4fr_.8fr]">
      <Panel title="Activity inbox" detail="Preview of notification categories"><div className="flex flex-wrap items-center justify-between gap-2"><ChoiceBar items={filters} value={filter} onChange={setFilter} label="Notification categories"/><Button type="button" size="sm" variant="outline" disabled><CheckCheck className="h-4 w-4"/>Mark all read</Button></div><div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-5 py-14 text-center"><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-100 text-blue-600"><Bell className="h-6 w-6"/></div><h2 className="mt-4 text-base font-semibold">{filters.find(f => f.id === filter)?.label} notifications · Preview</h2><p className="mx-auto mt-2 max-w-sm text-sm text-slate-500">Connect the notification service to load real activity in this view.</p></div></Panel>
      <div className="space-y-5"><Panel title="Delivery channels" detail="Planned notification capabilities">{[{ icon: MessageSquare, name: 'Message & mention alerts' }, { icon: Video, name: 'Meeting reminders' }, { icon: ShieldCheck, name: 'Security & system updates' }, { icon: BellRing, name: 'Desktop and browser alerts' }].map(item => <div key={item.name} className="flex items-center gap-3 text-sm"><item.icon className="h-4 w-4 shrink-0 text-blue-600"/><span className="min-w-0 flex-1">{item.name}</span><PreviewBadge>Coming soon</PreviewBadge></div>)}</Panel>
      <Panel title="Browser permission" detail="Actual capability check, not a delivery test"><p aria-live="polite" className="rounded-xl bg-slate-50 p-3 text-sm font-medium">{permission}</p><Button type="button" variant="outline" size="sm" onClick={checkPermission}>Check again</Button><p className="text-xs text-slate-500">No permission request or notification is triggered by this page.</p><Button type="button" variant="outline" className="w-full" onClick={onSettings}>Open settings</Button></Panel></div>
    </div>
  </div>;
}
