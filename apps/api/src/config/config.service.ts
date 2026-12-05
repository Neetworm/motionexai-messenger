import { Injectable } from '@nestjs/common';
import { loadApiConfig, type AppConfig } from '@motionexai/config';

/**
 * Typed configuration service.
 *
 * Loads and validates the API configuration once and exposes it read-only.
 * Fails fast at startup if required environment values are missing or invalid.
 */
@Injectable()
export class ConfigService {
  private readonly config: AppConfig;

  constructor() {
    this.config = loadApiConfig();
  }

  get nodeEnv(): string {
    return this.config.common.nodeEnv;
  }

  get port(): number {
    return this.config.api.port;
  }

  get logLevel(): string {
    return this.config.api.logLevel;
  }

  get databaseUrl(): string {
    return this.config.api.database.url;
  }

  get keycloak(): Readonly<import('@motionexai/config').KeycloakConfig> {
    return this.config.api.identity.keycloak;
  }

  get session(): Readonly<import('@motionexai/config').SessionConfig> {
    return this.config.api.identity.session;
  }
}
