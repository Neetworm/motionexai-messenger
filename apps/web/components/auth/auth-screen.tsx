'use client';

/**
 * Auth screen — shown when the user is unauthenticated or signed out.
 * Provides the Keycloak OIDC sign-in entry point and surfaces any error
 * from a failed sign-in attempt.
 */
import * as React from 'react';
import { useAuth } from '@/lib/auth-provider';
import { PremiumLanding } from './premium-landing';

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

  return <PremiumLanding onSignIn={handleSignIn} submitting={submitting} error={error}/>;
}
