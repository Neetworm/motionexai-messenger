/**
 * Root loading boundary. Shown while a route segment is resolving.
 */
export default function AppLoading() {
  return (
    <main className="premium-root premium-loading-screen flex min-h-screen items-center justify-center p-8">
      <div className="flex flex-col items-center gap-3" role="status" aria-live="polite">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-primary" />
        <p className="text-muted-foreground">Loading…</p>
      </div>
    </main>
  );
}
