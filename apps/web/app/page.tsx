'use client';

import { useAuth } from '@/lib/auth-provider';
import { AuthScreen } from '@/components/auth/auth-screen';
import { OnboardingScreen } from '@/components/onboarding/onboarding-screen';
import { AppShell } from '@/components/shell/app-shell';

export default function HomePage() {
  const { status, identity, workspaces, activeWorkspace, error, clearError, openWorkspacePicker } = useAuth();
  if (status === 'loading') return <main className="flex min-h-screen items-center justify-center bg-background"><div className="flex flex-col items-center gap-3 text-muted-foreground"><div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent"/><p className="text-sm">Loading MotionexAI…</p></div></main>;
  if (status !== 'authenticated' || !identity) return <AuthScreen error={error} onClearError={clearError}/>;
  if (!activeWorkspace) return <OnboardingScreen workspaces={workspaces}/>;
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2 text-xs">
      <span><strong>{activeWorkspace.name}</strong> · {activeWorkspace.role} · Authenticated workspace — collaboration screens are local previews</span>
      <button type="button" onClick={openWorkspacePicker} className="rounded-md border border-border px-3 py-1 text-primary">Manage workspaces</button>
    </div>
    <AppShell key={`${identity.userId}:${activeWorkspace.tenantId}`}/>
  </>;
}
