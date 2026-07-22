import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from './config.schema';

/**
 * Typed accessor over the validated Situ environment configuration.
 *
 * Wraps the underlying `@nestjs/config` {@link ConfigService}, whose store is
 * populated from the zod-validated `process.env` (see `AppConfigModule`).
 */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  private get<K extends keyof AppConfig>(key: K): AppConfig[K] {
    return this.config.get(key, { infer: true });
  }

  get nodeEnv(): string {
    return this.get('NODE_ENV');
  }

  get databaseUrl(): string {
    return this.get('DATABASE_URL');
  }

  get redisUrl(): string {
    return this.get('REDIS_URL');
  }

  get natsUrl(): string {
    return this.get('NATS_URL');
  }

  get keycloak(): {
    url: string;
    realm: string;
    clientId: string;
    clientSecret: string;
  } {
    return {
      url: this.get('KEYCLOAK_URL'),
      realm: this.get('KEYCLOAK_REALM'),
      clientId: this.get('KEYCLOAK_CLIENT_ID'),
      clientSecret: this.get('KEYCLOAK_CLIENT_SECRET'),
    };
  }

  get openfgaApiUrl(): string {
    return this.get('OPENFGA_API_URL');
  }

  get stripe(): { apiBase: string; secretKey: string; webhookSecret: string } {
    return {
      apiBase: this.get('STRIPE_API_BASE'),
      secretKey: this.get('STRIPE_SECRET_KEY'),
      webhookSecret: this.get('STRIPE_WEBHOOK_SECRET'),
    };
  }

  get smtp(): { host: string; port: number } {
    return {
      host: this.get('SMTP_HOST'),
      port: this.get('SMTP_PORT'),
    };
  }

  /** OTLP/HTTP collector base endpoint; traces are exported to `${url}/v1/traces`. */
  get otelExporterOtlpEndpoint(): string {
    return this.get('OTEL_EXPORTER_OTLP_ENDPOINT');
  }

  get publicBaseUrl(): string {
    return this.get('PUBLIC_BASE_URL');
  }

  get webBaseUrl(): string {
    return this.get('WEB_BASE_URL');
  }

  /**
   * Secret used to sign/verify the short-lived native onboarding session JWT
   * (app-level magic-link path). Distinct from Keycloak enterprise SSO.
   */
  get authSessionSecret(): string {
    return this.get('AUTH_SESSION_SECRET');
  }
}
