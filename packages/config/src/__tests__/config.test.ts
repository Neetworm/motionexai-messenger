import { describe, expect, it } from 'vitest';
import {
  ConfigValidationError,
  loadApiConfig,
  loadWebConfig,
  loadWorkerConfig,
} from '../index';

/**
 * A complete, valid API environment. Individual keys can be overridden (or
 * deleted) per test so each case isolates one validation rule.
 */
function validApiEnv(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    NODE_ENV: 'development',
    API_PORT: '3001',
    LOG_LEVEL: 'info',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    KEYCLOAK_ISSUER: 'http://127.0.0.1:18080/realms/master',
    KEYCLOAK_AUDIENCE: 'motionexai-api',
    KEYCLOAK_CLIENT_ID: 'motionexai-web',
    AUTH_SESSION_SECRET: 'a-strong-dev-secret-0123456789',
    ...overrides,
  };
}

describe('config/loadApiConfig', () => {
  it('builds a valid config from a complete environment', () => {
    const config = loadApiConfig(validApiEnv());
    expect(config.common.nodeEnv).toBe('development');
    expect(config.api.port).toBe(3001);
    expect(config.api.logLevel).toBe('info');
    expect(config.api.database.url).toBe('postgresql://user:pass@localhost:5432/db');
    expect(config.api.identity.keycloak.issuer).toBe('http://127.0.0.1:18080/realms/master');
    expect(config.api.identity.keycloak.audience).toBe('motionexai-api');
    expect(config.api.identity.keycloak.clientId).toBe('motionexai-web');
    expect(config.api.identity.session.secret).toBe('a-strong-dev-secret-0123456789');
    expect(config.api.identity.session.ttlSeconds).toBe(3600);
  });

  it('preserves the configured issuer verbatim (no normalization)', () => {
    // The issuer is used for exact, case-sensitive `iss` validation against
    // Keycloak tokens, so it must be preserved unchanged (not lowercased, not
    // stripped of trailing slashes).
    const issuer = 'http://Keycloak.Example.COM/realms/master';
    const config = loadApiConfig(validApiEnv({ KEYCLOAK_ISSUER: issuer }));
    expect(config.api.identity.keycloak.issuer).toBe(issuer);
  });

  it('throws ConfigValidationError when a required value is missing', () => {
    expect(() => loadApiConfig({ NODE_ENV: 'development' })).toThrow(ConfigValidationError);
  });

  it('rejects an invalid port', () => {
    expect(() => loadApiConfig(validApiEnv({ API_PORT: '70000' }))).toThrow(
      ConfigValidationError,
    );
  });

  it('rejects an invalid log level', () => {
    expect(() => loadApiConfig(validApiEnv({ LOG_LEVEL: 'loud' }))).toThrow(
      ConfigValidationError,
    );
  });

  it('rejects a missing DATABASE_URL', () => {
    const env = validApiEnv();
    delete env.DATABASE_URL;
    expect(() => loadApiConfig(env)).toThrow(ConfigValidationError);
  });

  it('rejects a weak session secret', () => {
    expect(() => loadApiConfig(validApiEnv({ AUTH_SESSION_SECRET: 'short' }))).toThrow(
      ConfigValidationError,
    );
  });

  it('rejects a malformed Keycloak issuer', () => {
    expect(() => loadApiConfig(validApiEnv({ KEYCLOAK_ISSUER: 'not-a-url' }))).toThrow(
      ConfigValidationError,
    );
  });

  // --- Issuer URL validation (proper URL parsing, not a regex) ---

  it('rejects an issuer with an unsupported protocol', () => {
    expect(() =>
      loadApiConfig(validApiEnv({ KEYCLOAK_ISSUER: 'ftp://id.example.com/realms/master' })),
    ).toThrow(ConfigValidationError);
    expect(() =>
      loadApiConfig(validApiEnv({ KEYCLOAK_ISSUER: 'ws://id.example.com/realms/master' })),
    ).toThrow(ConfigValidationError);
  });

  it('rejects an issuer that is a malformed URL', () => {
    // No scheme at all.
    expect(() =>
      loadApiConfig(validApiEnv({ KEYCLOAK_ISSUER: '://missing-scheme.example.com' })),
    ).toThrow(ConfigValidationError);
    // Scheme present but no host.
    expect(() => loadApiConfig(validApiEnv({ KEYCLOAK_ISSUER: 'http://' }))).toThrow(
      ConfigValidationError,
    );
  });

  it('accepts http and https issuers with a hostname', () => {
    const httpConfig = loadApiConfig(
      validApiEnv({ KEYCLOAK_ISSUER: 'http://localhost:8080/realms/master' }),
    );
    expect(httpConfig.api.identity.keycloak.issuer).toBe('http://localhost:8080/realms/master');
    const httpsConfig = loadApiConfig(
      validApiEnv({ KEYCLOAK_ISSUER: 'https://id.example.com/realms/master' }),
    );
    expect(httpsConfig.api.identity.keycloak.issuer).toBe('https://id.example.com/realms/master');
  });

  // --- Session TTL validation ---

  it('accepts a valid custom session TTL', () => {
    const config = loadApiConfig(validApiEnv({ AUTH_SESSION_TTL_SECONDS: '1800' }));
    expect(config.api.identity.session.ttlSeconds).toBe(1800);
  });

  it('defaults the session TTL to 3600 when unset', () => {
    const env = validApiEnv();
    delete env.AUTH_SESSION_TTL_SECONDS;
    const config = loadApiConfig(env);
    expect(config.api.identity.session.ttlSeconds).toBe(3600);
  });

  it('rejects a zero session TTL', () => {
    expect(() => loadApiConfig(validApiEnv({ AUTH_SESSION_TTL_SECONDS: '0' }))).toThrow(
      ConfigValidationError,
    );
  });

  it('rejects a negative session TTL', () => {
    expect(() => loadApiConfig(validApiEnv({ AUTH_SESSION_TTL_SECONDS: '-60' }))).toThrow(
      ConfigValidationError,
    );
  });

  it('rejects a non-integer session TTL', () => {
    expect(() => loadApiConfig(validApiEnv({ AUTH_SESSION_TTL_SECONDS: '1.5' }))).toThrow(
      ConfigValidationError,
    );
    expect(() => loadApiConfig(validApiEnv({ AUTH_SESSION_TTL_SECONDS: 'abc' }))).toThrow(
      ConfigValidationError,
    );
  });
});

describe('config/loadWebConfig', () => {
  it('returns config and no problems when complete', () => {
    const { config, problems } = loadWebConfig({ NEXT_PUBLIC_APP_URL: 'http://localhost:3000' });
    expect(problems).toHaveLength(0);
    expect(config.appUrl).toBe('http://localhost:3000');
  });

  it('reports a problem when the URL is missing', () => {
    const { problems } = loadWebConfig({});
    expect(problems.length).toBeGreaterThan(0);
  });
});

describe('config/loadWorkerConfig', () => {
  it('builds a valid worker config', () => {
    const config = loadWorkerConfig({ WORKER_INTERVAL_MS: '30000' });
    expect(config.intervalMs).toBe(30000);
  });

  it('rejects a non-positive interval', () => {
    expect(() => loadWorkerConfig({ WORKER_INTERVAL_MS: '0' })).toThrow(ConfigValidationError);
  });
});
