'use client';

import { useState } from 'react';
import { Building2, UserRound, ShieldCheck, ArrowLeftRight, Bell, LockKeyhole } from 'lucide-react';
import type { WorkspaceSummary, MemberProfile } from '@motionexai/contracts';
import { Avatar, getInitials } from '@motionexai/ui';
import { Button, Panel, PreviewHeading, PreviewBadge, PreviewNotice, ChoiceBar, PreviewSwitch } from './common';

const tabs = [{ id: 'profile', label: 'My profile' }, { id: 'preferences', label: 'Preferences' }, { id: 'workspace', label: 'Workspace' }, { id: 'security', label: 'Security' }] as const;
const defaultPreferences = { desktop: false, sound: false, compact: false, presence: false };
const prefs = [
  { key: 'desktop', label: 'Desktop notifications', detail: 'Preview the control for native notification preferences.' },
  { key: 'sound', label: 'Notification sounds', detail: 'Preview the control for audible alerts.' },
  { key: 'compact', label: 'Compact layout', detail: 'Preview the control for denser workspace spacing.' },
  { key: 'presence', label: 'Presence indicators', detail: 'Preview the control for availability display.' },
] as const;

export function SettingsPreview({ self, workspace, onSwitchWorkspace }: { self: MemberProfile; workspace: WorkspaceSummary; onSwitchWorkspace: () => void }) {
  const [tab, setTab] = useState<(typeof tabs)[number]['id']>('profile');
  const [preferences, setPreferences] = useState(defaultPreferences);
  // Never persist or apply these values: there is no accepted settings mutation contract.
  const valid = self.tenantId === workspace.tenantId && self.status === 'active';
  if (!valid) return <PreviewNotice>Verified workspace settings are unavailable. Refresh the workspace before continuing.</PreviewNotice>;
  return <div className="space-y-5">
    <PreviewHeading title="Settings" detail="Review your verified profile and workspace, and explore upcoming preference and security controls."/>
    <ChoiceBar items={tabs} value={tab} onChange={setTab} label="Settings sections"/>
    {tab === 'profile' && <Panel title="Your profile" detail="Read-only information from your current organization membership."><div className="flex flex-wrap items-center gap-4 rounded-2xl bg-slate-50 p-4"><Avatar className="h-14 w-14 shrink-0 text-lg">{getInitials(self.displayName)}</Avatar><div className="min-w-0 flex-1"><h2 className="break-words text-lg font-semibold">{self.displayName}</h2><p className="break-all text-sm text-slate-500">{self.email ?? 'Email unavailable'}</p></div><span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-semibold capitalize text-blue-800">{self.role}</span></div><div className="grid gap-3 sm:grid-cols-2"><InfoRow icon={UserRound} label="Membership status" value={self.status}/><InfoRow icon={Building2} label="Organization" value={workspace.name}/></div><PreviewNotice>Profile editing and avatar upload are coming soon. The details shown here are verified; no editable profile data is simulated.</PreviewNotice></Panel>}
    {tab === 'preferences' && <Panel title="Personal preferences" detail="Interactive layout preview; these switches do not change application behavior."><PreviewNotice>All switches are local rehearsal values, not your saved settings. No changes are written to the server or browser storage.</PreviewNotice>{prefs.map(p => <PreviewSwitch key={p.key} label={p.label} detail={p.detail} checked={preferences[p.key]} onChange={checked => setPreferences(old => ({ ...old, [p.key]: checked }))}/>)}<div className="flex flex-wrap items-center justify-between gap-2"><Button type="button" variant="outline" onClick={() => setPreferences(defaultPreferences)}>Reset preview</Button><PreviewBadge>Preference persistence · Coming soon</PreviewBadge></div></Panel>}
    {tab === 'workspace' && <Panel title="Workspace details" detail="Actual selected organization and current membership"><div className="grid gap-3 sm:grid-cols-2"><InfoRow icon={Building2} label="Workspace name" value={workspace.name}/><InfoRow icon={Building2} label="Workspace slug" value={workspace.slug}/><InfoRow icon={ShieldCheck} label="Your role" value={self.role}/><InfoRow icon={UserRound} label="Membership status" value={self.status}/></div><Button type="button" className="h-auto min-h-10 whitespace-normal" onClick={onSwitchWorkspace}><ArrowLeftRight className="h-4 w-4"/>Switch workspace or accept invitation</Button><PreviewNotice>Branding, localization and organization-wide preferences await backend integration. No settings mutation is available here.</PreviewNotice></Panel>}
    {tab === 'security' && <Panel title="Security & access" detail="Current identity boundary and planned policy controls"><div className="grid gap-3 sm:grid-cols-2"><InfoRow icon={ShieldCheck} label="Current access" value="Verified organization membership"/><InfoRow icon={LockKeyhole} label="Authentication" value="Keycloak / OIDC application session"/></div>{[{ icon: LockKeyhole, label: 'IP and device policies' }, { icon: ShieldCheck, label: 'Session management' }, { icon: Bell, label: 'Security notification preferences' }].map(p => <div key={p.label} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm"><p.icon className="h-4 w-4 shrink-0 text-blue-600"/><span className="flex-1">{p.label}</span><PreviewBadge>Coming soon</PreviewBadge></div>)}<p className="text-xs text-slate-500">These previews neither change security policy nor imply any additional access.</p></Panel>}
  </div>;
}

function InfoRow({ icon: Icon, label, value }: { icon: typeof Building2; label: string; value: string }) {
  return <div className="flex items-start gap-3 rounded-xl border border-slate-200 p-4"><span className="rounded-lg bg-blue-50 p-2 text-blue-600"><Icon className="h-4 w-4"/></span><div className="min-w-0"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 break-words text-sm font-medium">{value}</p></div></div>;
}
