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

// specs/106-url-ssrf-boundary (epic #331): the integrations-boundary escape
// hatch, mirroring `tenantIdp.allowInsecureHttp`'s own clamp-in-production
// test exactly — there is exactly one place this can be got wrong (the
// config service, not any call site), so it is the one place tested.
describe('AppConfigService.integrations.allowInsecureUrls — clamped in production', () => {
  it('is true in a non-production env when the env var requests it', () => {
    const config = makeConfig({ NODE_ENV: 'development', INTEGRATIONS_ALLOW_INSECURE_URL: 'true' });
    expect(config.integrations.allowInsecureUrls).toBe(true);
  });

  it('defaults to false in a non-production env when the env var is unset', () => {
    const config = makeConfig({ NODE_ENV: 'development' });
    expect(config.integrations.allowInsecureUrls).toBe(false);
  });

  it('is FORCED false in production even when the env var requests it', () => {
    const config = makeConfig({ NODE_ENV: 'production', INTEGRATIONS_ALLOW_INSECURE_URL: 'true' });
    expect(config.integrations.allowInsecureUrls).toBe(false);
  });
});

describe('AppConfigService.domainClaimDnsServers — local development only', () => {
  it('is the system resolver ([]) by default', () => {
    expect(makeConfig({ NODE_ENV: 'development' }).domainClaimDnsServers).toEqual([]);
  });

  it('splits and trims the list outside production', () => {
    const config = makeConfig({ NODE_ENV: 'development', DOMAIN_CLAIM_DNS_SERVERS: ' 127.0.0.1:15353, ,::1 ' });
    expect(config.domainClaimDnsServers).toEqual(['127.0.0.1:15353', '::1']);
  });

  it('is FORCED empty in production: a resolver of the operator\'s choosing could prove any domain', () => {
    const config = makeConfig({ NODE_ENV: 'production', DOMAIN_CLAIM_DNS_SERVERS: '127.0.0.1:15353' });
    expect(config.domainClaimDnsServers).toEqual([]);
  });
});

describe('AppConfigService.integrationsPrivateHttp — deployment gate for the plain-http opt-in', () => {
  it('is empty by default, which refuses the opt-in for every organization', () => {
    expect(makeConfig({ NODE_ENV: 'production' }).integrationsPrivateHttp).toEqual({ orgIds: [], cidrs: [] });
  });

  it('splits and trims both comma-separated lists, and is honoured in production', () => {
    const config = makeConfig({
      NODE_ENV: 'production',
      INTEGRATIONS_PRIVATE_HTTP_ORG_IDS: ' 11111111-1111-4111-8111-111111111111 , ,22222222-2222-4222-8222-222222222222',
      INTEGRATIONS_PRIVATE_HTTP_CIDRS: '10.0.1.60/32, fd00::/8',
    });
    expect(config.integrationsPrivateHttp).toEqual({
      orgIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'],
      cidrs: ['10.0.1.60/32', 'fd00::/8'],
    });
  });
});

// specs/20260921-101054-war-room-chat-context (T033, FR-021, research R7).
describe('AppConfigService.chatReaction — addressing policy (20260921-101054)', () => {
  it('alwaysReply is opt-in: only the literal "true" enables answer-everything', () => {
    expect(makeConfig({ CHAT_REACTION_ALWAYS_REPLY: 'false' }).chatReaction.alwaysReply).toBe(false);
    expect(makeConfig({ CHAT_REACTION_ALWAYS_REPLY: 'true' }).chatReaction.alwaysReply).toBe(true);
    expect(makeConfig({}).chatReaction.alwaysReply).toBe(false);
  });

  it('questionGraceMs passes the parsed schema value through, falling back to 20000 on a missing value', () => {
    expect(makeConfig({ CHAT_REACTION_QUESTION_GRACE_MS: 5000 }).chatReaction.questionGraceMs).toBe(5000);
    expect(makeConfig({ CHAT_REACTION_QUESTION_GRACE_MS: 0 }).chatReaction.questionGraceMs).toBe(0);
    expect(makeConfig({}).chatReaction.questionGraceMs).toBe(20_000);
  });
});

// specs/20261002-second-brain-learning-cycle (FR-027).
describe('AppConfigService.orgLearning: the learning pass (20261002)', () => {
  it('is on, with the model, by default: only the literal "false" turns either off', () => {
    expect(makeConfig({}).orgLearning).toEqual({ enabled: true, useModel: true, modelTimeoutMs: 120_000, mergeDistance: 0.25 });
    expect(makeConfig({ ORG_LEARNING_ENABLED: 'true', ORG_LEARNING_USE_MODEL: 'true' }).orgLearning).toMatchObject({ enabled: true, useModel: true });
    expect(makeConfig({ ORG_LEARNING_ENABLED: 'false' }).orgLearning).toMatchObject({ enabled: false, useModel: true });
    expect(makeConfig({ ORG_LEARNING_USE_MODEL: 'false' }).orgLearning).toMatchObject({ enabled: true, useModel: false });
  });

  it('modelTimeoutMs passes the parsed schema value through, falling back to 120000 on a missing value', () => {
    expect(makeConfig({ ORG_LEARNING_MODEL_TIMEOUT_MS: 30_000 }).orgLearning.modelTimeoutMs).toBe(30_000);
    expect(makeConfig({}).orgLearning.modelTimeoutMs).toBe(120_000);
  });

  it('mergeDistance passes the parsed schema value through, falling back to 0.25 on a missing or impossible value', () => {
    expect(makeConfig({ ORG_LEARNING_MERGE_DISTANCE: 0.1 }).orgLearning.mergeDistance).toBe(0.1);
    expect(makeConfig({}).orgLearning.mergeDistance).toBe(0.25);
    expect(makeConfig({ ORG_LEARNING_MERGE_DISTANCE: 7 }).orgLearning.mergeDistance).toBe(0.25);
  });
});

describe('AppConfigService.authSessionSecret', () => {
  const DEFAULT = 'dev-only-session-secret-change-me';

  it('returns the development default outside production', () => {
    expect(makeConfig({ NODE_ENV: 'development', AUTH_SESSION_SECRET: DEFAULT }).authSessionSecret).toBe(DEFAULT);
  });

  it('refuses the development default or an empty key in production', () => {
    expect(() => makeConfig({ NODE_ENV: 'production', AUTH_SESSION_SECRET: DEFAULT }).authSessionSecret).toThrow(
      /AUTH_SESSION_SECRET/,
    );
    expect(() => makeConfig({ NODE_ENV: 'production', AUTH_SESSION_SECRET: '' }).authSessionSecret).toThrow(
      /AUTH_SESSION_SECRET/,
    );
  });

  it('returns a real key in production', () => {
    const secret = 'k'.repeat(64);
    expect(makeConfig({ NODE_ENV: 'production', AUTH_SESSION_SECRET: secret }).authSessionSecret).toBe(secret);
  });
});

describe('AppConfigService.voiceProviders.media.apiUrl — Egress bypasses the proxy path (2026-09-27)', () => {
  it('uses LIVEKIT_API_URL when set, leaving the browser-facing LIVEKIT_URL alone', () => {
    const media = makeConfig({
      LIVEKIT_URL: 'wss://api-dev.landfalls.ai/rtc',
      LIVEKIT_API_URL: 'http://livekit:7880',
    }).voiceProviders.media;
    expect(media.url).toBe('wss://api-dev.landfalls.ai/rtc');
    expect(media.apiUrl).toBe('http://livekit:7880');
  });

  it('falls back to LIVEKIT_URL, which is right when that URL has no path', () => {
    const media = makeConfig({ LIVEKIT_URL: 'ws://localhost:7880' }).voiceProviders.media;
    expect(media.apiUrl).toBe('ws://localhost:7880');
  });
});

// specs/20261002-124029-practice-rooms (Demo sandbox): the one switch that decides
// whether the feature exists for an organization.
describe('AppConfigService Demo sandbox switch (PRACTICE_ENABLED)', () => {
  it('is off by default, for a blank value and for the literal off', () => {
    for (const value of [undefined, '', '  ', 'off', ' OFF ']) {
      const config = makeConfig({ PRACTICE_ENABLED: value as string });
      expect(config.practiceEnabledFor('acme')).toBe(false);
      expect(config.practiceEnabledAnywhere).toBe(false);
    }
  });

  it('all turns it on for every organization', () => {
    const config = makeConfig({ PRACTICE_ENABLED: 'all' });
    expect(config.practiceEnabledFor('acme')).toBe(true);
    expect(config.practiceEnabledFor('landfall')).toBe(true);
    expect(config.practiceEnabledAnywhere).toBe(true);
  });

  it('a list turns it on for the named organizations only, matched exactly', () => {
    const config = makeConfig({ PRACTICE_ENABLED: 'landfall, Acme ,' });
    expect(config.practiceEnabledFor('landfall')).toBe(true);
    expect(config.practiceEnabledFor('acme')).toBe(true);
    expect(config.practiceEnabledFor('ACME')).toBe(true);
    expect(config.practiceEnabledFor('acme-two')).toBe(false);
    expect(config.practiceEnabledFor('land')).toBe(false);
    expect(config.practiceEnabledFor('')).toBe(false);
    expect(config.practiceEnabledAnywhere).toBe(true);
  });

  it('the engine endpoint falls back to the public sandbox address', () => {
    expect(makeConfig({ DEMO_AWS_ENDPOINT_URL: 'https://sandbox.example' }).practiceEngineEndpoint).toBe('https://sandbox.example');
    expect(makeConfig({ DEMO_AWS_ENDPOINT_URL: 'https://sandbox.example', PRACTICE_ENGINE_ENDPOINT_URL: '  ' }).practiceEngineEndpoint).toBe('https://sandbox.example');
    expect(makeConfig({ DEMO_AWS_ENDPOINT_URL: 'https://sandbox.example', PRACTICE_ENGINE_ENDPOINT_URL: 'http://localstack:4566' }).practiceEngineEndpoint).toBe('http://localstack:4566');
  });

  it('the cap defaults to one run at a time', () => {
    expect(makeConfig({}).practiceMaxConcurrent).toBe(1);
    expect(makeConfig({ PRACTICE_MAX_CONCURRENT: 3 }).practiceMaxConcurrent).toBe(3);
  });
});

// specs/20261017-103618-handoff-brief: the automatic catch-up send kill switch.
describe('AppConfigService catch-up auto-send (CATCH_UP_AUTO_SEND)', () => {
  it('is on by default and off only for the literal false', () => {
    expect(makeConfig({}).catchUpAutoSend).toBe(true);
    expect(makeConfig({ CATCH_UP_AUTO_SEND: 'false' }).catchUpAutoSend).toBe(false);
  });
});

// specs/20261017-oncall-routing-autopage: the automatic paging off switch and cap.
describe('AppConfigService automatic paging (AUTO_PAGE_*)', () => {
  it('is on by default and off for an explicit negative', () => {
    expect(makeConfig({}).autoPageEnabled).toBe(true);
    for (const v of ['false', '0', 'off', 'no', ' FALSE ']) expect(makeConfig({ AUTO_PAGE_ENABLED: v }).autoPageEnabled).toBe(false);
  });

  it('caps 10 rounds per 10 minutes by default, both configurable', () => {
    expect(makeConfig({}).autoPageMaxRounds).toBe(10);
    expect(makeConfig({}).autoPageWindowMinutes).toBe(10);
    expect(makeConfig({ AUTO_PAGE_MAX_ROUNDS: 3, AUTO_PAGE_WINDOW_MINUTES: 5 }).autoPageMaxRounds).toBe(3);
    expect(makeConfig({ AUTO_PAGE_MAX_ROUNDS: 3, AUTO_PAGE_WINDOW_MINUTES: 5 }).autoPageWindowMinutes).toBe(5);
  });
});
