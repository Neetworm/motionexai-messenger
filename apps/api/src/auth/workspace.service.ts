/**
 * Workspace provisioning service (M4).
 *
 * Implements the workspace switcher: creating a new workspace (organization)
 * with an initial owner membership, and listing the workspaces the authenticated
 * user belongs to across all tenants.
 *
 * Security invariants:
 *   - The authenticated user is resolved from the validated application session,
 *     never from a client-supplied userId. The session token is validated
 *     end-to-end (signature, expiry, revocation) before any work is done.
 *   - Only the creator receives the initial owner membership. The role is fixed
 *     to `owner` server-side; a client-supplied role is never trusted.
 *   - Workspace creation is a single atomic PostgreSQL transaction: the
 *     Organization and the owner Membership are inserted together. If either
 *     fails, both roll back.
 *   - Workspace listing is scoped to the caller's own user id via the M4
 *     user-scoped SELECT policy on `memberships` (driven by the
 *     transaction-scoped `app.user_id` context). A user can never enumerate
 *     another user's workspaces.
 *   - RLS is never disabled and the migration-owner connection is never used for
 *     runtime operations. The runtime role gains no BYPASSRLS or ownership.
 */
import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TENANT_CONTEXT_SETTING } from '../database/database.constants';
import { SessionService } from './session.service';
import { InvalidSessionTokenError } from './session-token';
import type {
  CreateWorkspaceResponse,
  WorkspaceListResponse,
} from '@motionexai/contracts';

/** Maximum length of a workspace display name. */
const MAX_NAME_LENGTH = 100;

/**
 * Normalize a workspace name to a URL-safe slug.
 *
 * Lowercased, non-alphanumeric runs collapsed to single hyphens, leading and
 * trailing hyphens trimmed. The result is bounded to 80 characters so the
 * unique slug index (VARCHAR(200)) is never a concern.
 */
function normalizeSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/**
 * Validate a workspace name, throwing HTTP 400 for invalid input.
 *
 * A valid name is a non-empty string (after trimming) of at most 100 characters
 * that normalizes to a non-empty slug (at least one letter or digit). The
 * returned value is the trimmed display name; the slug is derived separately.
 */
function validateWorkspaceName(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new BadRequestException('A workspace name is required');
  }
  const name = raw.trim();
  if (name.length === 0) {
    throw new BadRequestException('A workspace name is required');
  }
  if (name.length > MAX_NAME_LENGTH) {
    throw new BadRequestException(
      `Workspace name must be at most ${MAX_NAME_LENGTH} characters`,
    );
  }
  if (normalizeSlug(name).length === 0) {
    throw new BadRequestException(
      'Workspace name must contain at least one letter or number',
    );
  }
  return name;
}

@Injectable()
export class WorkspaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  /**
   * Create a workspace for the authenticated user.
   *
   * Flow:
   *   1. Validate the session token end-to-end and resolve the authenticated
   *      user from the session record (never from client input).
   *   2. Validate the workspace name (HTTP 400 on invalid input).
   *   3. In a SINGLE atomic interactive transaction:
   *      a. generate a unique slug (collision-safe),
   *      b. insert the active Organization,
   *      c. set the transaction-scoped tenant context to the new org id,
   *      d. insert the active owner Membership for the authenticated user.
   *   4. Return the created organization and membership.
   *
   * If any step fails, the whole transaction rolls back — the organization and
   * the membership are never left half-created. A concurrent slug collision is
   * caught by the unique slug index (P2002) and rolls the transaction back,
   * which is the correct safe behavior (no duplicate slug is ever created).
   */
  async createWorkspace(
    sessionToken: string,
    rawName: unknown,
  ): Promise<CreateWorkspaceResponse> {
    // Resolve the authenticated user from the validated session — never from a
    // client-supplied userId. Invalid/expired/revoked sessions fail closed with
    // HTTP 401 (consistent with the M3 auth flows).
    let session;
    try {
      ({ session } = await this.sessions.validate(sessionToken));
    } catch (err) {
      if (err instanceof InvalidSessionTokenError) {
        throw new UnauthorizedException('Invalid or expired session');
      }
      throw err;
    }
    const userId = session.userId;

    const name = validateWorkspaceName(rawName);

    const result = await this.prisma.$transaction(async (tx) => {
      const slug = await this.generateUniqueSlug(tx, name);

      // Insert the active Organization (global table; runtime role has INSERT).
      const organization = await tx.organization.create({
        data: { name, slug, status: 'active' },
      });

      // Establish the tenant context to the NEW org so the membership INSERT
      // satisfies the RLS WITH CHECK policy (tenant_id must equal the
      // transaction-scoped app.tenant_id). Transaction-scoped (SET LOCAL).
      await tx.$queryRaw`SELECT set_config(${TENANT_CONTEXT_SETTING}, ${organization.id}, true)`;

      // Insert the owner membership for the authenticated user. Role is fixed
      // server-side to 'owner'; only the creator receives this membership.
      const membership = await tx.membership.create({
        data: {
          tenantId: organization.id,
          userId,
          role: 'owner',
          status: 'active',
        },
      });

      const general = await tx.channel.create({ data: {
        tenantId: organization.id, name: 'General', description: 'Default organization-wide channel',
        visibility: 'public', isDefault: true, createdBy: userId,
      } });
      // General participation is implicit for every active tenant membership.
      await tx.auditEvent.create({ data: {
        tenantId: organization.id, actorUserId: userId, action: 'channel.created', targetId: general.id,
      } });
      return { organization, membership };
    });

    return {
      organization: {
        tenantId: result.organization.id,
        name: result.organization.name,
        slug: result.organization.slug,
        status: result.organization.status,
      },
      membership: {
        tenantId: result.membership.tenantId,
        userId: result.membership.userId,
        role: result.membership.role,
        status: result.membership.status,
      },
    };
  }

  /**
   * List the workspaces the authenticated user is an active member of.
   *
   * The session is validated end-to-end and the user is resolved from the
   * session record. The listing runs in a user-scoped transaction that sets
   * `app.user_id` to the caller's identity; the M4 user-scoped SELECT policy on
   * `memberships` then permits reading ONLY the caller's own membership rows
   * across all tenants. The query is additionally filtered by `userId` and
   * `status: 'active'`, so inactive memberships are never returned. A user can
   * never enumerate another user's workspaces.
   */
  async listWorkspaces(sessionToken: string): Promise<WorkspaceListResponse> {
    let session;
    try {
      ({ session } = await this.sessions.validate(sessionToken));
    } catch (err) {
      if (err instanceof InvalidSessionTokenError) {
        throw new UnauthorizedException('Invalid or expired session');
      }
      throw err;
    }
    const userId = session.userId;

    const memberships = await this.prisma.transactionWithUser(userId, (tx) =>
      tx.membership.findMany({
        where: { userId, status: 'active' },
        select: {
          tenantId: true,
          role: true,
          status: true,
          tenant: { select: { id: true, name: true, slug: true, status: true } },
        },
      }),
    );

    return memberships.map((m) => ({
      tenantId: m.tenantId,
      name: m.tenant.name,
      slug: m.tenant.slug,
      role: m.role,
      status: m.status,
    }));
  }

  /**
   * Generate a collision-safe unique slug for a workspace name.
   *
   * Starts from the normalized base slug and, if it already exists, appends a
   * numeric suffix (`-2`, `-3`, …) until a free slug is found. Runs inside the
   * creation transaction so the existence check and the insert share the same
   * transaction. The unique slug index is the final backstop: a concurrent
   * insert of the same slug raises P2002 and rolls the whole transaction back.
   */
  private async generateUniqueSlug(
    tx: Prisma.TransactionClient,
    name: string,
  ): Promise<string> {
    const base = normalizeSlug(name);
    let candidate = base;
    let counter = 1;
    for (;;) {
      const existing = await tx.organization.findUnique({
        where: { slug: candidate },
        select: { id: true },
      });
      if (!existing) return candidate;
      counter += 1;
      candidate = `${base}-${counter}`;
    }
  }
}
