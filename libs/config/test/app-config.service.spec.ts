import type { ConfigService } from '@nestjs/config';
import { AppConfigService } from '../src/app-config.service';
import type { AppConfig } from '../src/config.schema';

/** A minimal fake — `AppConfigService` only ever calls `.get(key)`. */
function makeConfig(values: Partial<AppConfig>): AppConfigService {
  const fake = {
    get: (key: keyof AppConfig) => values[key],
  } as ConfigService<AppConfig, true>;
  return new AppConfigService(fake);
}

describe('AppConfigService.githubApp — real bug, 2026-08-21', () => {
  // The actual PEM stored in SSM before this fix: JSON-string artifacts (a
  // stray wrapping quote pair, literal `\n` instead of real line breaks) that
  // `createSign(...).sign()` would reject outright. This fix's job is to
  // correctly unescape the *intended* single-line storage format — literal
  // `\n` standing in for real line breaks, no wrapping quotes — not to also
  // paper over that extra corruption, so the fixture below is already clean
  // of it (matches what's actually in SSM after the accompanying AWS CLI fix).
  const escapedPem = '-----BEGIN RSA PRIVATE KEY-----\\nMIIEpAIBAAKCAQEA...\\n-----END RSA PRIVATE KEY-----\\n';
  const realPem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA...\n-----END RSA PRIVATE KEY-----\n';

  it('unescapes a single-line, literal-\\n-encoded private key back into a real multi-line PEM', () => {
    const config = makeConfig({ GITHUB_APP_ID: '123', GITHUB_APP_PRIVATE_KEY: escapedPem, GITHUB_APP_WEBHOOK_SECRET: 'whsec', GITHUB_APP_SLUG: 'my-app' });
    expect(config.githubApp.privateKey).toBe(realPem);
  });

  it('is a no-op on a value that already has real newlines (forward-compatible with a correctly-stored value)', () => {
    const config = makeConfig({ GITHUB_APP_ID: '123', GITHUB_APP_PRIVATE_KEY: realPem, GITHUB_APP_WEBHOOK_SECRET: 'whsec', GITHUB_APP_SLUG: 'my-app' });
    expect(config.githubApp.privateKey).toBe(realPem);
  });

  it('enabled stays false when the (unescaped) private key is still blank', () => {
    const config = makeConfig({ GITHUB_APP_ID: '123', GITHUB_APP_PRIVATE_KEY: '', GITHUB_APP_WEBHOOK_SECRET: 'whsec', GITHUB_APP_SLUG: '' });
    expect(config.githubApp.enabled).toBe(false);
  });

  it('enabled is true once appId/privateKey/webhookSecret are all non-empty', () => {
    const config = makeConfig({ GITHUB_APP_ID: '123', GITHUB_APP_PRIVATE_KEY: escapedPem, GITHUB_APP_WEBHOOK_SECRET: 'whsec', GITHUB_APP_SLUG: '' });
    expect(config.githubApp.enabled).toBe(true);
  });
});
