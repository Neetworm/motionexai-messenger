import { defineConfig } from 'vitest/config';

/**
 * Single test runner for the monorepo.
 * Packages contain their own focused tests; the root runs them all.
 */
export default defineConfig({
  test: {
    environment: 'node',
    globals: false,
    include: [
      'packages/*/src/__tests__/**/*.test.ts',
      'packages/*/test/**/*.test.ts',
      'apps/*/src/**/__tests__/**/*.test.ts',
      'apps/web/lib/__tests__/**/*.test.ts',
      'apps/web/lib/messaging/__tests__/**/*.test.ts',
      'apps/*/test/**/*.test.ts',
    ],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage',
    },
  },
});
