'use client';

/**
 * Auth screen — shown when the user is unauthenticated or signed out.
 * Provides the Keycloak OIDC sign-in entry point and surfaces any error
 * from a failed sign-in attempt.
 */
import * as React from 'react';
import { ShieldCheck, Loader2, AlertCircle } from 'lucide-react';
import { useAuth } from '@/lib/auth-provider';
import { Button } from '@motionexai/ui';

export function AuthScreen({
  error,
  onClearError,
}: {
  error: string | null;
  onClearError: () => void;
}) {
  const { signIn } = useAuth();
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => { if (error) setSubmitting(false); }, [error]);

  const handleSignIn = () => {
    setSubmitting(true);
    onClearError();
    // signIn redirects the browser to Keycloak; the submitting state is
    // cosmetic for the brief moment before navigation.
    signIn();
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md animate-fade-in">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <ShieldCheck className="h-6 w-6" />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">MotionexAI Messenger</h1>
            <p className="text-sm text-muted-foreground">
              Sign in with your workspace account to continue.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-8 shadow-sm">
          <Button
            type="button"
            onClick={handleSignIn}
            disabled={submitting}
            className="w-full"
            size="lg"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Redirecting…
              </>
            ) : (
              'Sign in with Keycloak'
            )}
          </Button>

          <p className="mt-4 text-center text-xs text-muted-foreground">
            Secured with OAuth 2.0 Authorization Code + PKCE.
          </p>
        </div>

        {error ? (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="flex-1">
              <p className="font-medium">Sign-in problem</p>
              <p className="text-destructive/80">{error}</p>
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}
