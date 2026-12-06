'use client';

import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Button, Input, Panel, Empty } from '@/components/organization/common';

export { Button, Input, Panel, Empty };

export function PreviewBadge({ children = 'Preview' }: { children?: ReactNode }) {
  return <span className="inline-flex shrink-0 items-center rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700">{children}</span>;
}

export function PreviewHeading({ title, detail }: { title: string; detail: string }) {
  return <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-[.2em] text-blue-600">Workspace · Product preview</p><h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">{title}</h1><p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">{detail}</p></div>
    <PreviewBadge />
  </div>;
}

export function PreviewNotice({ children }: { children: ReactNode }) {
  return <div className="flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50/70 p-4 text-sm leading-5 text-blue-900"><Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-blue-600"/><div className="min-w-0">{children}</div></div>;
}

export function ChoiceBar<T extends string>({ items, value, onChange, label }: { items: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string }) {
  return <div role="group" aria-label={label} className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">{items.map(item => <button type="button" key={item.id} aria-pressed={value === item.id} onClick={() => onChange(item.id)} className={`rounded-lg px-3 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${value === item.id ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-50'}`}>{item.label}</button>)}</div>;
}

export function PreviewSwitch({ label, detail, checked, onChange }: { label: string; detail: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <div className="flex items-center justify-between gap-4 border-b border-slate-100 py-4 last:border-0"><div className="min-w-0"><p className="text-sm font-semibold text-slate-800">{label}</p><p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p></div><button type="button" role="switch" aria-label={label} aria-checked={checked} onClick={() => onChange(!checked)} className={`relative h-6 w-11 shrink-0 rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${checked ? 'bg-blue-600' : 'bg-slate-300'}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${checked ? 'left-0.5 translate-x-5' : 'left-0.5'}`}/></button></div>;
}
