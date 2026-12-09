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
import { ArrowRight, Loader2, AlertCircle, Plus, X, Search, Sparkles } from 'lucide-react';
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
  const [workspaceQuery, setWorkspaceQuery] = React.useState('');
  const [nameError, setNameError] = React.useState<string | null>(null);
  const createTrigger = React.useRef<HTMLButtonElement>(null);
  const restoreCreateFocus = React.useRef(false);
  React.useEffect(() => {
    if (!showCreateForm && restoreCreateFocus.current) {
      restoreCreateFocus.current = false;
      createTrigger.current?.focus();
    }
  }, [showCreateForm]);

  const hasWorkspaces = workspaces.length > 0;
  const query = workspaceQuery.trim().toLowerCase();
  const visibleWorkspaces = workspaces.filter(w => !query || `${w.name} ${w.slug}`.toLowerCase().includes(query));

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
    restoreCreateFocus.current = true;
    setShowCreateForm(false);
    setName('');
    setNameError(null);
  };

  return (
    <main className="premium-board premium-root">
      <header className="premium-board-header">
        <div className="premium-wordmark"><span className="premium-brand-mark"><Sparkles aria-hidden="true"/></span><span>MotionexAI <small>Messenger</small></span></div>
        <div className="premium-board-header-label">Workspace board</div>
        {identity && <div className="premium-board-identity"><Avatar className="h-10 w-10 shrink-0">{getInitials(identity.displayName)}</Avatar><div><strong>{identity.displayName}</strong><small>Signed in</small></div></div>}
      </header>
      <div className="premium-board-content">
        <section className="premium-board-hero" aria-labelledby="board-title">
          <div className="premium-aurora" aria-hidden="true"/>
          <div className="premium-board-hero-copy"><span className="premium-eyebrow"><Sparkles size={15} aria-hidden="true"/> Your collaboration space</span>
            <h1 id="board-title">{identity ? `Welcome back, ${identity.displayName}!` : 'Welcome to MotionexAI.'}</h1>
            <p>{hasWorkspaces ? 'Choose a workspace to continue collaborating.' : 'Create your first workspace or accept an invitation to get started.'}</p>
          </div>
        </section>
        {error ? (
          <div role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{error}</p>
          </div>
        ) : null}

        <div className="premium-board-actions">
          <Button type="button" variant="outline" size="sm" disabled={accepting || submitting || switchingId !== null} onClick={() => void refreshWorkspaces().catch(err => setNameError(err instanceof Error ? err.message : 'Could not refresh workspaces.'))}>Refresh workspaces</Button>
          <Button type="button" variant="ghost" size="sm" disabled={accepting || submitting || switchingId !== null} onClick={() => void signOut()}>Use another account / sign out</Button>
        </div>
        <section className="premium-board-invitation" aria-label="Accept an employee invitation">
          <AcceptInvitation disabled={submitting || switchingId !== null} onBusyChange={setAccepting}/>
        </section>
        {nameError && hasWorkspaces && !showCreateForm ? <p role="alert" className="mb-3 text-sm text-destructive">{nameError}</p> : null}
        {/* Show the creation form when requested, or when there are no
            workspaces yet. Form visibility is independent of submit state. */}
        {showCreateForm || !hasWorkspaces ? (
          <Card className="premium-board-form">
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
                  autoFocus={hasWorkspaces}
                  aria-invalid={!!nameError}
                  aria-describedby={nameError ? 'workspace-name-error' : undefined}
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
                  <p id="workspace-name-error" role="alert" className="text-sm text-destructive">{nameError}</p>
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
          <section className="premium-board-workspaces" aria-labelledby="workspaces-title">
            <div className="premium-board-section-head"><div><span className="premium-mini-label">Your organizations</span><h2 id="workspaces-title">Your workspaces</h2><p>Select an authorized workspace to enter.</p></div><Button ref={createTrigger} type="button" disabled={submitting || switchingId !== null || accepting} onClick={() => setShowCreateForm(true)}><Plus className="h-4 w-4"/> Create workspace</Button></div>
            <label className="premium-board-search"><Search aria-hidden="true" size={19}/><span className="sr-only">Search workspaces</span><input type="search" placeholder="Search workspaces…" value={workspaceQuery} onChange={e => setWorkspaceQuery(e.target.value)}/></label>
            <p className="premium-board-count" role="status">{visibleWorkspaces.length} of {workspaces.length} workspaces</p>
            {switchingId && <p role="status" className="premium-board-count">Opening the selected workspace…</p>}
            <div className="premium-workspace-grid">
              {visibleWorkspaces.map(w => (
                <button key={w.tenantId} type="button" onClick={() => void handleSwitch(w)} disabled={switchingId !== null || submitting || accepting} className={`premium-workspace-card premium-workspace-${workspaceColor(w.tenantId)}`}>
                  <div className="premium-workspace-card-top"><span className="premium-workspace-initial">{getInitials(w.name)}</span>{w.role ? <span className="premium-workspace-role">{w.role}</span> : null}</div>
                  <div className="premium-workspace-name"><strong>{w.name}</strong><small>{w.slug}</small></div>
                  <span className="premium-workspace-open">{switchingId === w.tenantId ? <>Opening workspace… <Loader2 className="animate-spin" size={17} aria-hidden="true"/></> : <>Open workspace <ArrowRight size={17} aria-hidden="true"/></>}</span>
                </button>
              ))}
              <button type="button" onClick={() => setShowCreateForm(true)} disabled={submitting || switchingId !== null || accepting} className="premium-workspace-create"><span><Plus size={25} aria-hidden="true"/></span><strong>Create a new workspace</strong><small>Start a collaboration space</small></button>
            </div>
            {!visibleWorkspaces.length && <p className="premium-board-empty">No workspaces match your search. Try another name or slug.</p>}
          </section>
        )}
      </div>
    </main>
  );
}

/** Deterministic visual identity only; not an authorization or data key. */
function workspaceColor(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (Math.imul(hash, 31) + id.charCodeAt(i)) >>> 0;
  return hash % 5;
}
