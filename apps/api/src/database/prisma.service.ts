import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { TENANT_CONTEXT_SETTING, USER_CONTEXT_SETTING } from './database.constants';

/**
 * A UUID v4-ish validator. The tenant id flows from authenticated context
 * (future auth middleware), never from an untrusted request body. We still
 * validate the shape before pushing it into `set_config` so a malformed value
 * fails fast instead of silently producing a non-matching RLS context.
 */
const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * Centralized Prisma access for the API.
 *
 * Extends `PrismaClient` and manages the connection lifecycle so the runtime
 * role connects once on startup and disconnects gracefully on shutdown. All
 * database access in the API goes through this service (or a tenant-scoped
 * transaction from it), never through a directly-instantiated client.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log('Prisma connected (runtime role; tenant isolation enforced by RLS)');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
    this.logger.log('Prisma disconnected');
  }

  /**
   * Run a callback inside a Prisma interactive transaction with the tenant
   * context established for the duration of that transaction only.
   *
   * The tenant id is applied via `set_config('app.tenant_id', <uuid>, true)`.
   * The trailing `true` makes the setting transaction-scoped (SET LOCAL), so:
   *   - it is visible to RLS policies for every statement in this transaction,
   *   - it is discarded when the transaction ends (no session-level leakage),
   *   - it cannot be set once and reused across transactions.
   *
   * There is intentionally NO global mutable tenant variable: the tenant id is
   * a required argument, established from authenticated context at the call
   * site, and never read from an untrusted body.
   *
   * Fail-closed: if `tenantId` is missing or malformed we throw before opening
   * the transaction, so a tenant-scoped operation can never run without context.
   *
   * @param tenantId The tenant (organization) id from authenticated context.
   * @param fn The work to run with the tenant context in place.
   */
  async transactionWithTenant<T>(
    tenantId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    if (!UUID_PATTERN.test(tenantId)) {
      throw new Error(`Invalid tenant id for tenant-scoped transaction: ${tenantId}`);
    }

    return this.$transaction(async (tx) => {
      // Transaction-scoped tenant context (SET LOCAL). The tagged $queryRaw API
      // is Prisma's type-safe, parameterized form for a statement that returns
      // rows; set_config returns the value it set, so a query (not an execute)
      // is the correct API. Values are parameterized, never string-concatenated.
      await tx.$queryRaw`SELECT set_config(${TENANT_CONTEXT_SETTING}, ${tenantId}, true)`;
      return fn(tx);
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  /**
   * Run a callback inside a Prisma interactive transaction with the caller's
   * user identity established for the duration of that transaction only.
   *
   * The user id is applied via `set_config('app.user_id', <uuid>, true)`.
   * The trailing `true` makes the setting transaction-scoped (SET LOCAL), so
   * it is visible to the M4 user-scoped SELECT policy on `memberships` for
   * every statement in this transaction and is discarded when the transaction
   * ends (no session-level leakage).
   *
   * This is used ONLY for the workspace switcher: listing the caller's own
   * memberships across all tenants. The user id is a required argument,
   * established from the authenticated session at the call site, and never
   * read from an untrusted body.
   *
   * Fail-closed: if `userId` is missing or malformed we throw before opening
   * the transaction, so a user-scoped operation can never run without context.
   *
   * @param userId The authenticated caller's user id.
   * @param fn The work to run with the user context in place.
   */
  async transactionWithUser<T>(
    userId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    if (!UUID_PATTERN.test(userId)) {
      throw new Error(`Invalid user id for user-scoped transaction: ${userId}`);
    }

    return this.$transaction(async (tx) => {
      // Transaction-scoped user context (SET LOCAL). Parameterized, never
      // string-concatenated. Drives the user-scoped SELECT policy on
      // memberships so the caller can read only their own rows.
      await tx.$queryRaw`SELECT set_config(${USER_CONTEXT_SETTING}, ${userId}, true)`;
      return fn(tx);
    }, { maxWait: 10_000, timeout: 30_000 });
  }
}
