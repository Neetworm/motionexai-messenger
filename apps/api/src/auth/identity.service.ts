/**
 * Global identity resolution (M3, ADR-004).
 *
 * Keycloak is the system of record for authentication; the application
 * database is the system of record for who belongs to which tenant and what
 * role they hold. The `users` table is the local mirror of the global
 * identity, keyed by the Keycloak subject (`sub`).
 *
 * `resolveOrCreate` is called after a token is validated against Keycloak. It
 * finds the local user by `keycloak_sub`, creating one on first login. It does
 * NOT create any membership — memberships are the tenant gate and are created
 * only through the membership/provisioning flows (later milestones).
 */
import { Injectable } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { KeycloakClaims } from './token-validator';

/** The authenticated global identity, as exposed to the application. */
export interface ResolvedIdentity {
  readonly user: User;
  readonly keycloakSub: string;
}

@Injectable()
export class IdentityService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolve the global identity for a validated Keycloak subject, creating the
   * local user mirror on first login.
   *
   * The display name and email come from the verified Keycloak claims (never
   * from client input). On subsequent logins refresh the email and its verification flag from validated claims.
   *
   * Concurrency: two simultaneous first-time logins for the same Keycloak
   * subject can both miss the initial lookup and both attempt to create the
   * row. One create wins; the other hits the `keycloak_sub` unique constraint
   * (Prisma P2002). That is NOT an error — the row already exists — so the
   * unique-constraint error is caught and the existing row is re-fetched and
   * returned. This prevents avoidable HTTP 500 responses from a benign race.
   */
  async resolveOrCreate(claims: KeycloakClaims): Promise<ResolvedIdentity> {
    const existing = await this.prisma.user.findUnique({
      where: { keycloakSub: claims.sub },
    });
    if (existing) {
      const user = await this.refreshEmail(existing, claims);
      return { user, keycloakSub: claims.sub };
    }

    try {
      const user = await this.prisma.user.create({
        data: {
          keycloakSub: claims.sub,
          email: claims.email,
          emailVerified: Boolean(claims.email && claims.emailVerified),
          displayName: claims.displayName ?? claims.preferredUsername ?? claims.sub,
        },
      });
      return { user, keycloakSub: claims.sub };
    } catch (err) {
      // Unique-constraint violation: a concurrent first-time login created the
      // row between our lookup and our create. Re-fetch and return it instead
      // of surfacing a 500.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const created = await this.prisma.user.findUnique({
          where: { keycloakSub: claims.sub },
        });
        if (created) {
          const user = await this.refreshEmail(created, claims);
          return { user, keycloakSub: claims.sub };
        }
      }
      throw err;
    }
  }

  private async refreshEmail(user: User, claims: KeycloakClaims): Promise<User> {
    const emailVerified = Boolean(claims.email && claims.emailVerified);
    if (user.email === claims.email && user.emailVerified === emailVerified) return user;
    return this.prisma.user.update({ where: { id: user.id }, data: { email: claims.email, emailVerified } });
  }

  /** Load an identity by local user id (used by the tenant guard). */
  async findById(userId: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id: userId } });
  }
}
