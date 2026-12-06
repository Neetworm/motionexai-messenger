'use client';

/**
 * Workspace onboarding screen — shown after authentication when the user has
 * no active workspace. Handles three cases:
 *   - Zero workspaces: a polished create-workspace form (POST /v1/tenants).
 *   - Existing workspaces: a selection experience + a "create new workspace"
 *     action that reveals the creation form (form visibility is separate from
 *     request loading state).
 *
 * The user cannot assign roles; the backend sets the creator as owner.
 */
import * as React from 'react';
import { Building2, Loader2, AlertCircle, Check, Plus, X } from 'lucide-react';
import { useAuth } from '@/lib/auth-provider';
import { AcceptInvitation } from '@/components/organization/accept-invitation';
import {
  Button,
  Input,
  Label,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  Badge,
  Avatar,
  getInitials,
} from '@motionexai/ui';
import type { WorkspaceSummary } from '@motionexai/contracts';

export function OnboardingScreen({
  workspaces,
}: {
  workspaces: readonly WorkspaceSummary[];
}) {
  const { createWorkspace, switchWorkspace, identity, error, clearError, signOut, refreshWorkspaces } = useAuth();

  // Form visibility is separate from request loading state.
  const [showCreateForm, setShowCreateForm] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [accepting, setAccepting] = React.useState(false);
  const [switchingId, setSwitchingId] = React.useState<string | null>(null);
  const [name, setName] = React.useState('');
  const [nameError, setNameError] = React.useState<string | null>(null);

  const hasWorkspaces = workspaces.length > 0;

  const validateName = (value: string): string | null => {
    const trimmed = value.trim();
    if (!trimmed) return 'Workspace name is required.';
    if (trimmed.length > 80) return 'Keep the name under 80 characters.';
    return null;
  };

  const handleCreate = async () => {
    if (submitting || switchingId || accepting) return;
    const validationError = validateName(name);
    if (validationError) {
      setNameError(validationError);
      return;
    }
    setNameError(null);
    setSubmitting(true);
    clearError();
    try {
      // createWorkspace creates the org, switches to it, verifies the
      // tenant-bound session, and updates auth state — which re-renders the
      // shell away from this screen.
      await createWorkspace(name.trim());
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create workspace.';
      setNameError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSwitch = async (w: WorkspaceSummary) => {
    if (submitting || switchingId || accepting) return;
    setSwitchingId(w.tenantId);
    clearError();
    try {
      await switchWorkspace(w.tenantId);
    } catch {
      setSwitchingId(null);
    }
  };

  const handleCancelCreate = () => {
    setShowCreateForm(false);
    setName('');
    setNameError(null);
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-2xl animate-fade-in">
        {/* Header */}
        <div className="mb-8 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Building2 className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              {hasWorkspaces ? 'Choose a workspace' : 'Create your workspace'}
            </h1>
            <p className="text-sm text-muted-foreground">
              {identity
                ? `Welcome, ${identity.displayName}.`
                : 'Set up your collaboration space to get started.'}
            </p>
          </div>
        </div>

        {error ? (
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{error}</p>
          </div>
        ) : null}

        <div className="mb-5"><AcceptInvitation disabled={submitting || switchingId !== null} onBusyChange={setAccepting}/></div>
        <div className="mb-4 flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={accepting || submitting || switchingId !== null} onClick={() => void refreshWorkspaces().catch(err => setNameError(err instanceof Error ? err.message : 'Could not refresh workspaces.'))}>Refresh workspaces</Button>
          <Button type="button" variant="ghost" size="sm" disabled={accepting || submitting || switchingId !== null} onClick={() => void signOut()}>Use another account / sign out</Button>
        </div>
        {nameError && hasWorkspaces && !showCreateForm ? <p role="alert" className="mb-3 text-sm text-destructive">{nameError}</p> : null}
        {/* Show the creation form when requested, or when there are no
            workspaces yet. Form visibility is independent of submit state. */}
        {showCreateForm || !hasWorkspaces ? (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Create a workspace</CardTitle>
                  <CardDescription>
                    Name your workspace to get started. You&apos;ll be set up as the owner.
                  </CardDescription>
                </div>
                {hasWorkspaces ? (
                  <button
                    type="button"
                    onClick={handleCancelCreate}
                    disabled={submitting || accepting}
                    className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label="Close create form"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="workspace-name">Workspace name</Label>
                <Input
                  id="workspace-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. MotionexAI Engineering"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreate();
                  }}
                  disabled={submitting || accepting}
                  autoComplete="off"
                />
                {nameError ? (
                  <p className="text-sm text-destructive">{nameError}</p>
                ) : null}
              </div>
              <Button type="button" onClick={handleCreate} disabled={submitting || accepting} className="w-full">
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Creating…
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    Create workspace
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Your workspaces</CardTitle>
              <CardDescription>Select the workspace you&apos;d like to enter.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {workspaces.map((w) => (
                <button
                  key={w.tenantId}
                  type="button"
                  onClick={() => void handleSwitch(w)}
                  disabled={switchingId !== null || submitting || accepting}
                  className="flex w-full items-center gap-3 rounded-lg border border-border bg-background p-4 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60"
                >
                  <Avatar className="h-10 w-10">{getInitials(w.name)}</Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{w.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{w.slug}</p>
                  </div>
                  {w.role ? <Badge variant="secondary">{w.role}</Badge> : null}
                  {switchingId === w.tenantId ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  ) : (
                    <Check className="h-4 w-4 text-muted-foreground" />
                  )}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setShowCreateForm(true)}
                disabled={submitting || switchingId !== null || accepting}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border p-4 text-sm font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <Plus className="h-4 w-4" />
                Create a new workspace
              </button>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
