/**
 * Secure employee invitation service (O-02).
 *
 * Implements authorized invitation creation, listing, revocation, and
 * acceptance by an authenticated global identity.
 *
 * Security invariants:
 *   - Organization-specific invitations (tenant-scoped via RLS).
 *   - Normalized target email address.
 *   - Invited roles restricted by inviter permissions (never owner).
 *   - Cryptographically secure random invitation tokens (256-bit).
 *   - Only SHA-256 token hashes are persisted; raw tokens are never stored.
 *   - Expiring and single-use invitations.
 *   - Acceptance verifies the accepting identity against a verified OIDC
 *     email claim; missing or unverified emails are rejected.
 *   - Acceptance does not require an existing membership.
 *   - Tenant context is established only after securely verifying the
 *     invitation and accepting identity.
 *   - Membership creation and invitation consumption are atomic.
 *   - Concurrent acceptance does not create duplicate memberships.
 *   - Owner privileges are never granted through invitations.
 *   - Token hashes are never exposed in API responses.
 *   - Raw tokens are never logged.
 */
import { createHash, randomBytes } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Role, InvitationStatusValue } from '@motionexai/contracts';
import { InvitationStatus, Roles, parseRole } from '@motionexai/contracts';
import { PrismaService } from '../database/prisma.service';
import { RbacService, type ActorContext } from './rbac.service';
import { AuditService } from './audit.service';

/** Invitation validity period: 7 days. */
const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** UUID validator for invitation IDs. */
const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** Normalize an email address to lowercase + trimmed. */
function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Validate an email address format (basic RFC 5322 subset). */
function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** Compute the SHA-256 hash of a token, returned as a hex string. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Generate a cryptographically secure random invitation token (256-bit, base64url). */
function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** A minimal invitation view returned by the API. */
export interface InvitationViewResult {
  readonly invitationId: string;
  readonly tenantId: string;
  readonly targetEmail: string;
  readonly role: Role;
  readonly status: InvitationStatusValue;
  readonly createdAt: number;
  readonly expiresAt: number;
}

@Injectable()
export class InvitationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Create a new invitation.
   *
   * The authorized inviter (owner or admin) creates an invitation for a
   * target email with a non-owner role. The raw token is returned ONCE
   * during creation so the inviter can share it. Only the token hash is
   * persisted.
   */
  async create(
    actor: ActorContext,
    rawEmail: unknown,
    rawRole: unknown,
  ): Promise<{
    invitationId: string;
    tenantId: string;
    targetEmail: string;
    role: Role;
    status: InvitationStatusValue;
    expiresAt: number;
    invitationToken: string;
  }> {
    this.rbac.assertCanCreateInvitation(actor);

    // Validate the target email.
    if (typeof rawEmail !== 'string' || rawEmail.trim().length > 320 || !isValidEmail(rawEmail.trim())) {
      throw new BadRequestException('A valid email address is required');
    }
    const email = normalizeEmail(rawEmail);

    // Validate the role (non-owner, assignable).
    const role = this.rbac.validateAssignableRole(rawRole);
    this.rbac.assertCanManageInvitationRole(actor, role);

    // Generate a secure token and its hash.
    const token = generateToken();
    const tokenHash = hashToken(token);
    const expiresAt = Date.now() + INVITATION_TTL_MS;

    const invitation = await this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      this.rbac.assertCanManageInvitationRole(authorized, role);
      const created = await tx.invitation.create({
        data: {
          tenantId: actor.tenantId,
          email,
          role,
          tokenHash,
          status: InvitationStatus.Pending,
          expiresAt: new Date(expiresAt),
          inviterUserId: actor.userId,
        },
      });

      await this.audit.record(tx, authorized, 'invitation.created', created.id, {
        role,
      });

      return created;
    });

    // Return the raw token ONCE. It is never persisted or retrievable again.
    return {
      invitationId: invitation.id,
      tenantId: actor.tenantId,
      targetEmail: email,
      role,
      status: invitation.status as InvitationStatusValue,
      expiresAt,
      invitationToken: token,
    };
  }

  /**
   * List invitations for the active tenant.
   *
   * Only authorized administrators (owner or admin) can list invitations.
   * Token hashes are never included in the response.
   */
  async list(actor: ActorContext): Promise<InvitationViewResult[]> {
    this.rbac.assertCanListInvitations(actor);

    const invitations = await this.prisma.transactionWithTenant(actor.tenantId, (tx) =>
      tx.invitation.findMany({
        where: { tenantId: actor.tenantId },
        orderBy: { createdAt: 'desc' },
      }),
    );

    return invitations.map((i) => this.toView(i));
  }

  /**
   * Revoke a pending invitation.
   *
   * The actor must have permission to revoke invitations (owner or admin).
   * Only pending invitations can be revoked.
   */
  async revoke(
    actor: ActorContext,
    invitationId: string,
  ): Promise<{ invitationId: string; status: InvitationStatusValue }> {
    if (!UUID_PATTERN.test(invitationId)) {
      throw new BadRequestException('A valid invitation ID (UUID) is required');
    }

    this.rbac.assertCanRevokeInvitation(actor);

    return this.prisma.transactionWithTenant(actor.tenantId, async (tx) => {
      const authorized = await this.rbac.currentActor(tx, actor);
      const invitation = await tx.invitation.findUnique({
        where: { id: invitationId, tenantId: actor.tenantId },
        select: { id: true, tenantId: true, status: true, role: true },
      });

      if (!invitation || invitation.tenantId !== actor.tenantId) {
        throw new NotFoundException('Invitation not found');
      }

      if (invitation.status !== InvitationStatus.Pending) {
        throw new BadRequestException('Only pending invitations can be revoked');
      }

      this.rbac.assertCanManageInvitationRole(authorized, this.rbac.validateAssignableRole(invitation.role));
      const updated = await tx.invitation.updateMany({
        where: { id: invitationId, tenantId: actor.tenantId, status: InvitationStatus.Pending },
        data: { status: InvitationStatus.Revoked },
      });
      if (updated.count !== 1) throw new ConflictException('Invitation no longer pending');

      await this.audit.record(tx, authorized, 'invitation.revoked', invitation.id, {});

      return {
        invitationId,
        status: InvitationStatus.Revoked,
      };
    });
  }

  /**
   * Accept an invitation.
   *
   * The accepting identity must be a verified global identity with a verified
   * email that matches the invitation's target email. No existing membership
   * is required. Tenant context is established only after securely verifying
   * the invitation and accepting identity.
   *
   * Membership creation and invitation consumption are atomic. Concurrent
   * acceptance is safe: the unique constraint on (tenantId, userId) on
   * memberships prevents duplicate memberships, and the invitation status
   * update is conditional on it still being pending.
   */
  async accept(
    acceptingUserId: string,
    acceptingEmail: string | null,
    acceptingEmailVerified: boolean,
    rawToken: unknown,
  ): Promise<{ membershipId: string; tenantId: string; userId: string; role: Role; status: string }> {
    if (typeof rawToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
      throw new BadRequestException('Invalid invitation token format');
    }
    if (!acceptingEmail || !acceptingEmailVerified) {
      throw new UnauthorizedException('A verified email identity is required');
    }
    const email = normalizeEmail(acceptingEmail);
    const tokenHash = hashToken(rawToken);
    try {
      return await this.prisma.$transaction(async (tx) => {
        // This transaction starts without tenant authority. The SELECT-only
        // RLS capability permits only the matching secret + verified email.
        await tx.$queryRaw`SELECT set_config('app.tenant_id', '', true)`;
        await tx.$queryRaw`SELECT set_config('app.invitation_hash', ${tokenHash}, true)`;
        await tx.$queryRaw`SELECT set_config('app.invitation_email', ${email}, true)`;
        const candidate = await tx.invitation.findUnique({ where: { tokenHash }, select: { id: true, tenantId: true } });
        await tx.$queryRaw`SELECT set_config('app.invitation_hash', '', true)`;
        await tx.$queryRaw`SELECT set_config('app.invitation_email', '', true)`;
        if (!candidate) throw new NotFoundException('Invalid or expired invitation');
        // Tenant context is derived only from the verified capability lookup.
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${candidate.tenantId}, true)`;
        await this.rbac.lockTenant(tx, candidate.tenantId);
        const invitation = await tx.invitation.findFirst({ where: {
          id: candidate.id, tenantId: candidate.tenantId, tokenHash, email,
          status: InvitationStatus.Pending, expiresAt: { gt: new Date() },
        } });
        if (!invitation) throw new NotFoundException('Invalid or expired invitation');
        const role = parseRole(invitation.role);
        if (!role || role === Roles.Owner) throw new ForbiddenException('Invalid invitation role');
        // An invitation issued by a subsequently suspended/demoted administrator
        // cannot be used to regain or escalate privileges.
        const inviter = await tx.membership.findUnique({ where: { uq_membership_tenant_user: {
          tenantId: invitation.tenantId, userId: invitation.inviterUserId,
        } }, select: { role: true, status: true } });
        const inviterRole = parseRole(inviter?.role);
        const tenant = await tx.organization.findUnique({ where: { id: invitation.tenantId }, select: { status: true } });
        if (!inviterRole || inviter?.status !== 'active' || tenant?.status !== 'active') {
          throw new ForbiddenException('Invitation is no longer authorized');
        }
        this.rbac.assertCanManageInvitationRole({ userId: invitation.inviterUserId, tenantId: invitation.tenantId, role: inviterRole }, role);
        const existing = await tx.membership.findUnique({ where: { uq_membership_tenant_user: {
          tenantId: invitation.tenantId, userId: acceptingUserId,
        } }, select: { id: true } });
        if (existing) throw new ConflictException('A membership already exists; contact your administrator');
        // Claim the pending invitation before creating membership. Rollback
        // restores pending state if membership creation or audit fails.
        const consumed = await tx.invitation.updateMany({ where: {
          id: invitation.id, tenantId: invitation.tenantId, tokenHash, email,
          status: InvitationStatus.Pending, expiresAt: { gt: new Date() },
        }, data: { status: InvitationStatus.Accepted } });
        if (consumed.count !== 1) throw new ConflictException('Invitation no longer pending');
        const membership = await tx.membership.create({ data: {
          tenantId: invitation.tenantId, userId: acceptingUserId, role, status: 'active',
        } });
        await this.audit.record(tx, { userId: acceptingUserId, tenantId: invitation.tenantId, role },
          'invitation.accepted', invitation.id, { role });
        return { membershipId: membership.id, tenantId: membership.tenantId, userId: membership.userId, role, status: membership.status };
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('A membership already exists');
      }
      throw err;
    }
  }

  /** Convert a Prisma invitation row to a view (never includes token hash). */
  private toView(i: {
    id: string;
    tenantId: string;
    email: string;
    role: string;
    status: string;
    expiresAt: Date;
    createdAt: Date;
  }): InvitationViewResult {
    return {
      invitationId: i.id,
      tenantId: i.tenantId,
      targetEmail: i.email,
      role: i.role as Role,
      status: (i.status === InvitationStatus.Pending && i.expiresAt.getTime() <= Date.now() ? InvitationStatus.Expired : i.status) as InvitationStatusValue,
      createdAt: i.createdAt.getTime(),
      expiresAt: i.expiresAt.getTime(),
    };
  }
}
