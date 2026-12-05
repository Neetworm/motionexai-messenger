/**
 * M3 — Tenant switch controller tests.
 *
 * Exercises `TenantController.switch` with a stubbed `AuthService` to verify
 * that `tenantId` is validated as a UUID BEFORE any database operation:
 * malformed, missing, and non-string values return HTTP 400; a valid UUID
 * passes through to the service. No database is required for these tests.
 */
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { Request } from 'express';
import { TenantController } from '../tenant.controller';
import { AuthService } from '../auth.service';
import { WorkspaceService } from '../workspace.service';
import type {
  CreateWorkspaceResponse,
  TenantSwitchResponse,
  WorkspaceListResponse,
} from '@motionexai/contracts';

/** Build a fake Express request carrying the given Authorization header. */
function fakeReq(authorization?: string): Request {
  return { headers: authorization ? { authorization } : {} } as unknown as Request;
}

/** A valid RFC 4122 UUID (version 4). */
const VALID_UUID = '123e4567-e89b-42d3-a456-426614174000';

/** Build a controller backed by stub AuthService + WorkspaceService that record calls. */
function buildController(opts?: {
  switchImpl?: (token: string, tenantId: string) => Promise<TenantSwitchResponse>;
  createImpl?: (token: string, name: unknown) => Promise<CreateWorkspaceResponse>;
  listImpl?: (token: string) => Promise<WorkspaceListResponse>;
}) {
  const calls: { token: string; tenantId: string }[] = [];
  const authStub = {
    switchTenant: async (token: string, tenantId: string): Promise<TenantSwitchResponse> => {
      calls.push({ token, tenantId });
      if (opts?.switchImpl) return opts.switchImpl(token, tenantId);
      return { token: 'stub-token', tokenType: 'Bearer', expiresAt: 0, tenantId };
    },
  } as unknown as AuthService;

  const wsCalls: { token: string; name: unknown }[] = [];
  const listCalls: string[] = [];
  const workspacesStub = {
    createWorkspace: async (token: string, name: unknown): Promise<CreateWorkspaceResponse> => {
      wsCalls.push({ token, name });
      if (opts?.createImpl) return opts.createImpl(token, name);
      return {
        organization: { tenantId: 'stub-org', name: 'Stub', slug: 'stub', status: 'active' },
        membership: { tenantId: 'stub-org', userId: 'stub-user', role: 'owner', status: 'active' },
      };
    },
    listWorkspaces: async (token: string): Promise<WorkspaceListResponse> => {
      listCalls.push(token);
      if (opts?.listImpl) return opts.listImpl(token);
      return [];
    },
  } as unknown as WorkspaceService;

  const controller = new TenantController(authStub, workspacesStub);
  return { controller, calls, wsCalls, listCalls };
}

describe('TenantController (tenantId UUID validation)', () => {
  it('returns 400 when tenantId is missing', async () => {
    const { controller, calls } = buildController();
    await expect(
      controller.switch(fakeReq('Bearer tok'), { tenantId: '' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(calls).toHaveLength(0);
  });

  it('returns 400 when tenantId is not a string', async () => {
    const { controller, calls } = buildController();
    await expect(
      controller.switch(fakeReq('Bearer tok'), { tenantId: 12345 } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(calls).toHaveLength(0);
  });

  it('returns 400 when tenantId is a malformed (non-UUID) string', async () => {
    const { controller, calls } = buildController();
    await expect(
      controller.switch(fakeReq('Bearer tok'), { tenantId: 'not-a-uuid' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(calls).toHaveLength(0);
  });

  it('returns 400 when tenantId is a UUID-like but malformed value', async () => {
    const { controller, calls } = buildController();
    await expect(
      controller.switch(fakeReq('Bearer tok'), { tenantId: '123e4567-e89b-12d3-a456-42661417400' } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(calls).toHaveLength(0);
  });

  it('returns 401 when no bearer token is present', async () => {
    const { controller, calls } = buildController();
    await expect(
      controller.switch(fakeReq(undefined), { tenantId: VALID_UUID } as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(calls).toHaveLength(0);
  });

  it('passes a valid UUID through to the service', async () => {
    const { controller, calls } = buildController();
    const result = await controller.switch(fakeReq('Bearer tok'), { tenantId: VALID_UUID } as never);
    expect(result.tenantId).toBe(VALID_UUID);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ token: 'tok', tenantId: VALID_UUID });
  });

  it('accepts uppercase UUIDs', async () => {
    const upper = VALID_UUID.toUpperCase();
    const { controller, calls } = buildController();
    const result = await controller.switch(fakeReq('Bearer tok'), { tenantId: upper } as never);
    expect(result.tenantId).toBe(upper);
    expect(calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// M4 — Workspace create/list endpoints (tenantId UUID validation retained).
// ---------------------------------------------------------------------------
describe('TenantController (M4 workspace create/list)', () => {
  it('returns 401 when creating a workspace with no bearer token', async () => {
    const { controller, wsCalls } = buildController();
    await expect(
      controller.create(fakeReq(undefined), { name: 'Acme' } as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(wsCalls).toHaveLength(0);
  });

  it('passes the workspace name through to the service on create', async () => {
    const { controller, wsCalls } = buildController({
      createImpl: async (_token, name) => ({
        organization: {
          tenantId: 'stub-org',
          name: name as string,
          slug: 'stub',
          status: 'active',
        },
        membership: { tenantId: 'stub-org', userId: 'stub-user', role: 'owner', status: 'active' },
      }),
    });
    const result = await controller.create(fakeReq('Bearer tok'), { name: 'Acme Corp' } as never);
    expect(result.organization.name).toBe('Acme Corp');
    expect(wsCalls).toHaveLength(1);
    expect(wsCalls[0]).toEqual({ token: 'tok', name: 'Acme Corp' });
  });

  it('returns 401 when listing workspaces with no bearer token', async () => {
    const { controller, listCalls } = buildController();
    await expect(controller.list(fakeReq(undefined))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(listCalls).toHaveLength(0);
  });

  it('passes the session token through to the service on list', async () => {
    const { controller, listCalls } = buildController({
      listImpl: async () => [
        { tenantId: VALID_UUID, name: 'Acme', slug: 'acme', role: 'owner', status: 'active' },
      ],
    });
    const result = await controller.list(fakeReq('Bearer tok'));
    expect(result).toHaveLength(1);
    expect(result[0].role).toBe('owner');
    expect(listCalls).toEqual(['tok']);
  });
});
