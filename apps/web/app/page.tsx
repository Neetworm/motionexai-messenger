'use client';

import * as React from 'react';
import { useAuth } from '@/lib/auth-provider';
import { AuthScreen } from '@/components/auth/auth-screen';
import { OnboardingScreen } from '@/components/onboarding/onboarding-screen';
import { AppShell } from '@/components/shell/app-shell';

/** Local portfolio preview only. Never enable this flag in a deployed environment. */
const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

export default function HomePage() {
  const { status, workspaces, activeWorkspace, error, clearError } = useAuth();
  if (DEMO_MODE) return <AppShell />;

  if (status === 'loading') return <main className="flex min-h-screen items-center justify-center bg-background"><div className="flex flex-col items-center gap-3 text-muted-foreground"><div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent"/><p className="text-sm">Loading MotionexAI…</p></div></main>;
  if (status === 'unauthenticated') return <AuthScreen error={error} onClearError={clearError}/>;
  if (status === 'authenticated' && !activeWorkspace) return <OnboardingScreen workspaces={workspaces}/>;
  if (status === 'authenticated' && activeWorkspace) return <AppShell/>;
  return <AuthScreen error={error} onClearError={clearError}/>;
}
