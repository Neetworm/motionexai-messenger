'use client';

import { useAuth } from '@/lib/auth-provider';
import { AuthScreen } from '@/components/auth/auth-screen';
import { OnboardingScreen } from '@/components/onboarding/onboarding-screen';
import { AppShell } from '@/components/shell/app-shell';
import { AccessSessionMonitor } from '@/components/conditional-access/session-monitor';

export default function HomePage() {
  const { status, identity, workspaces, activeWorkspace, error, clearError } = useAuth();
  if (status === 'loading') return <main className="premium-root premium-loading-screen flex min-h-screen items-center justify-center bg-background"><div role="status" className="flex flex-col items-center gap-3 text-muted-foreground"><div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent"/><p className="text-sm">Loading MotionexAI…</p></div></main>;
  if (status !== 'authenticated' || !identity) return <AuthScreen error={error} onClearError={clearError}/>;
  if (!activeWorkspace) return <OnboardingScreen key={identity.userId} workspaces={workspaces}/>;
  return <><AccessSessionMonitor key={`access:${identity.userId}:${activeWorkspace.tenantId}`} userId={identity.userId} tenantId={activeWorkspace.tenantId}/><AppShell key={`${identity.userId}:${activeWorkspace.tenantId}:${activeWorkspace.role}`}/></>;
}
