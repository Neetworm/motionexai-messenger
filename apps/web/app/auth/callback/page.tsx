'use client';

/**
 * OIDC callback route — handles the Keycloak redirect back to the app after
 * the authorization-code-with-PKCE flow. Validates the state + code, exchanges
 * the code for tokens, and exchanges the OIDC token for a MotionexAI session.
 *
 * React Strict Mode is enabled. In development, Strict Mode mounts effects
 * twice (mount → cleanup → mount). The provider exposes a single-flight
 * `handleCallback` promise so the authorization code is exchanged exactly once
 * regardless of how many times the effect runs. The currently-mounted effect
 * awaits that shared promise and receives its result.
 *
 * On success redirects to `/`; on failure shows an inline, actionable error.
 * Authorization codes, tokens and PKCE verifiers are never logged.
 */
import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/auth-provider';
import { Button } from '@motionexai/ui';

export default function OidcCallbackPage() {
  const router = useRouter();
  const params = useSearchParams();
  const { handleCallback } = useAuth();

  const [status, setStatus] = React.useState<'working' | 'error'>('working');
  const [error, setError] = React.useState<string | null>(null);

  const code = params.get('code');
  const state = params.get('state');
  const errorParam = params.get('error');

  React.useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        if (errorParam) throw new Error('Keycloak sign-in failed. Please sign in again.');
        if (!code || !state) throw new Error('Missing authorization code or state. Please sign in again.');
        await handleCallback({ code, state });
        if (!cancelled) router.replace('/');
      } catch (err) {
        if (!cancelled) {
          setStatus('error');
          setError(err instanceof Error ? err.message : 'Sign-in failed.');
        }
      }
    };
    void run();
    return () => { cancelled = true; };
  }, [code, state, errorParam, handleCallback, router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md animate-fade-in rounded-xl border border-border bg-card p-8 text-center shadow-sm">
        {status === 'working' ? (
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">Completing sign-in…</p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4">
            <AlertCircle className="h-8 w-8 text-destructive" />
            <div>
              <p className="font-semibold">Sign-in failed</p>
              <p className="mt-1 text-sm text-muted-foreground">{error}</p>
            </div>
            <Button onClick={() => window.location.replace('/')}>Back to sign in</Button>
          </div>
        )}
      </div>
    </main>
  );
}
