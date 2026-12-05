'use client';

import { Button } from '@motionexai/ui';

/** 404 page for unmatched routes. */
export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-3xl font-bold">Page not found</h1>
      <p className="text-muted-foreground">The page you are looking for does not exist.</p>
      <Button variant="outline" onClick={() => (window.location.href = '/')}>
        Back to home
      </Button>
    </main>
  );
}
