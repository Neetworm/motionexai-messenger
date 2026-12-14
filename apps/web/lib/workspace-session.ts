import { ApiClientError } from '@motionexai/contracts';
import type { SessionExpectation } from './workspace-api';
import type { StoredApiSession } from './token-storage';
export interface SessionSnapshot {
    status: string;
    userId: string | null;
    tenantId: string | null;
    pickerOpen: boolean;
    signingOut: boolean;
}
interface SessionDependencies {
    snapshot: () => SessionSnapshot;
    loadSession: () => Promise<StoredApiSession | null>;
    loadOidc: () => Promise<{
        accessToken: string;
        expiresAt: number;
    } | null>;
    onUncertain: (token: string) => void;
}
/** Called INSIDE the AuthProvider's existing serial queue. Re-check context
 * after asynchronous storage reads, before dispatch. Cancellation stops queued
 * work, not an already dispatched request whose server outcome is unknown. */
export async function executeSessionRequest<T>(expected: SessionExpectation, dependencies: SessionDependencies, task: (token: string, oidc: string | null) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const check = () => {
        const scope = dependencies.snapshot();
        if (signal?.aborted || scope.signingOut || scope.status !== 'authenticated' ||
            scope.userId !== expected.userId ||
            (expected.tenantId !== undefined && (scope.pickerOpen || scope.tenantId !== expected.tenantId))) {
            throw new Error('Workspace or session changed. Reopen this view.');
        }
    };
    check();
    const stored = await dependencies.loadSession();
    const oidc = expected.oidcProof ? await dependencies.loadOidc() : null;
    check();
    if (!stored || stored.expiresAt <= Date.now() ||
        (expected.tenantId !== undefined && stored.tenantId !== expected.tenantId)) {
        throw new Error('Session is not ready. Retry after renewal or sign in again.');
    }
    if (expected.oidcProof && (!oidc || !oidc.accessToken || oidc.expiresAt <= Date.now())) {
        throw new Error('Current Keycloak identity proof is required. Retry after renewal or sign in again.');
    }
    try {
        return await task(stored.token, oidc?.accessToken ?? null);
    }
    catch (err) {
        // A transport timeout does not prove that the server stopped handling a
        // request. The provider will refuse to rebind that session to a workspace.
        if (err instanceof ApiClientError && err.status === 0)
            dependencies.onUncertain(stored.token);
        throw err;
    }
}
