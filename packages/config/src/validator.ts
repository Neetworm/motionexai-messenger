/**
 * Configuration validation.
 *
 * Pure functions that turn an untyped environment record into a typed config,
 * throwing a descriptive error when required values are missing or malformed.
 * Applications call this at startup to fail fast on bad configuration.
 */
import type {
  ApiConfig,
  AppConfig,
  CommonConfig,
  DatabaseConfig,
  Env,
  IdentityConfig,
  KeycloakConfig,
  LogLevel,
  SessionConfig,
  WebConfig,
  WorkerConfig,
} from './schema';

const LOG_LEVELS: readonly LogLevel[] = ['trace', 'debug', 'info', 'warn', 'error'];

/** Error raised when environment configuration is invalid. */
export class ConfigValidationError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigValidationError';
    this.problems = problems;
  }
}

function requireString(env: Env, key: string, problems: string[]): string {
  const value = env[key];
  if (value === undefined || value.trim() === '') {
    problems.push(`${key} is required`);
    return '';
  }
  return value.trim();
}

function parsePort(env: Env, key: string, problems: string[]): number {
  const raw = requireString(env, key, problems);
  if (raw === '') return 0;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    problems.push(`${key} must be a valid port (1-65535), got "${raw}"`);
    return 0;
  }
  return port;
}

function parsePositiveInt(env: Env, key: string, problems: string[]): number {
  const raw = requireString(env, key, problems);
  if (raw === '') return 0;
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    problems.push(`${key} must be a positive integer, got "${raw}"`);
    return 0;
  }
  return num;
}

/** Validate and build the common configuration. */
export function buildCommonConfig(env: Env, problems: string[]): CommonConfig {
  return { nodeEnv: requireString(env, 'NODE_ENV', problems) };
}

/** Validate and build the database configuration. */
export function buildDatabaseConfig(env: Env, problems: string[]): DatabaseConfig {
  return { url: requireString(env, 'DATABASE_URL', problems) };
}

/**
 * Validate that an issuer is a well-formed http(s) URL with a hostname.
 *
 * Uses the WHATWG `URL` parser (not a regex) so malformed URLs and
 * unsupported protocols are rejected reliably. The original issuer string is
 * returned **unchanged** (only trimmed by the caller) — it is never normalized,
 * because Keycloak token validation compares the `iss` claim against the
 * configured issuer exactly (case-sensitive), so the value must be preserved
 * verbatim for that check.
 */
function validateIssuerUrl(issuer: string, problems: string[]): string {
  if (issuer === '') return issuer;

  let url: URL;
  try {
    url = new URL(issuer);
  } catch {
    problems.push(`KEYCLOAK_ISSUER must be a valid http(s) URL, got "${issuer}"`);
    return issuer;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    problems.push(
      `KEYCLOAK_ISSUER must use the http or https protocol, got "${url.protocol}" in "${issuer}"`,
    );
    return issuer;
  }

  if (!url.hostname) {
    problems.push(`KEYCLOAK_ISSUER must include a hostname, got "${issuer}"`);
    return issuer;
  }

  return issuer;
}

/**
 * Validate and build the identity configuration (Keycloak + session).
 *
 * The Keycloak issuer must be a well-formed http(s) URL with a hostname (see
 * {@link validateIssuerUrl}); the session secret is required and must be a
 * non-empty string of at least 16 characters (a weak secret would let session
 * tokens be forged). The session TTL must be a positive integer; it defaults
 * to one hour when unset.
 */
export function buildIdentityConfig(env: Env, problems: string[]): IdentityConfig {
  const issuer = validateIssuerUrl(
    requireString(env, 'KEYCLOAK_ISSUER', problems),
    problems,
  );

  const secret = requireString(env, 'AUTH_SESSION_SECRET', problems);
  if (secret !== '' && secret.length < 16) {
    problems.push(
      `AUTH_SESSION_SECRET must be at least 16 characters for HS256 signing`,
    );
  }

  const ttlRaw = env.AUTH_SESSION_TTL_SECONDS;
  let ttlSeconds = 3600;
  if (ttlRaw !== undefined && ttlRaw.trim() !== '') {
    const num = Number(ttlRaw.trim());
    if (!Number.isInteger(num) || num <= 0) {
      problems.push(`AUTH_SESSION_TTL_SECONDS must be a positive integer, got "${ttlRaw}"`);
    } else {
      ttlSeconds = num;
    }
  }

  const keycloak: KeycloakConfig = {
    issuer,
    audience: requireString(env, 'KEYCLOAK_AUDIENCE', problems),
    clientId: requireString(env, 'KEYCLOAK_CLIENT_ID', problems),
  };
  const session: SessionConfig = { secret, ttlSeconds };
  return { keycloak, session };
}

/** Validate and build the API configuration. */
export function buildApiConfig(env: Env, problems: string[]): ApiConfig {
  const logLevelRaw = requireString(env, 'LOG_LEVEL', problems);
  const logLevel = (LOG_LEVELS as readonly string[]).includes(logLevelRaw)
    ? (logLevelRaw as LogLevel)
    : undefined;
  if (logLevel === undefined) {
    problems.push(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}`);
  }
  return {
    port: parsePort(env, 'API_PORT', problems),
    logLevel: logLevel ?? 'info',
    database: buildDatabaseConfig(env, problems),
    identity: buildIdentityConfig(env, problems),
  };
}

/** Validate and build the web configuration. */
export function buildWebConfig(env: Env, problems: string[]): WebConfig {
  return { appUrl: requireString(env, 'NEXT_PUBLIC_APP_URL', problems) };
}

/** Validate and build the worker configuration. */
export function buildWorkerConfig(env: Env, problems: string[]): WorkerConfig {
  return { intervalMs: parsePositiveInt(env, 'WORKER_INTERVAL_MS', problems) };
}

/**
 * Build the full API application configuration.
 * @throws ConfigValidationError when any required value is missing or invalid.
 */
export function loadApiConfig(env: Env = process.env): AppConfig {
  const problems: string[] = [];
  const config: AppConfig = {
    common: buildCommonConfig(env, problems),
    api: buildApiConfig(env, problems),
  };
  if (problems.length > 0) throw new ConfigValidationError(problems);
  return config;
}

/**
 * Build the web application configuration without throwing.
 * Returns the config and any problems so the caller can decide how to handle them.
 */
export function loadWebConfig(env: Env = process.env): { config: WebConfig; problems: string[] } {
  const problems: string[] = [];
  const config = buildWebConfig(env, problems);
  return { config, problems };
}

/**
 * Build the worker configuration.
 * @throws ConfigValidationError when any required value is missing or invalid.
 */
export function loadWorkerConfig(env: Env = process.env): WorkerConfig {
  const problems: string[] = [];
  const config = buildWorkerConfig(env, problems);
  if (problems.length > 0) throw new ConfigValidationError(problems);
  return config;
}
