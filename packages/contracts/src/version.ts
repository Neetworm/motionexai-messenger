/**
 * Contract versioning.
 *
 * The API and event contracts are versioned. Breaking changes require a new
 * major contract version. Consumers must be forward-compatible: unknown fields
 * are ignored, unknown schema versions are rejected safely.
 */

/** Current REST API contract version. All routes are served under `/v1`. */
export const API_VERSION = 'v1' as const;

/** REST API base path. */
export const API_BASE_PATH = `/${API_VERSION}` as const;

/** Current domain event schema version. */
export const EVENT_SCHEMA_VERSION = 1 as const;

/**
 * Domain event envelope. Every event emitted to the outbox carries a schema
 * version and event type so consumers can evolve independently.
 */
export interface DomainEvent<T extends string = string> {
  /** Event schema version. */
  readonly schemaVersion: number;
  /** Event type identifier, e.g. `message.created`. */
  readonly type: T;
  /** Tenant the event belongs to. Never sourced from client input. */
  readonly tenantId: string;
  /** Global user who caused the event, when applicable. */
  readonly actorId?: string;
  /** Event identifier for idempotent consumption and deduplication. */
  readonly eventId: string;
  /** Occurrence time (ISO 8601). */
  readonly occurredAt: string;
  /** Event-specific payload. */
  readonly payload: Record<string, unknown>;
}
