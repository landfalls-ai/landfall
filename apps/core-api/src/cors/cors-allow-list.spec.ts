import { buildAllowedOrigins, buildCorsOriginCheck, toOrigin } from './cors-allow-list';

function runCheck(
  allowedOrigins: readonly string[],
  opts: { allowLocalhostInDev: boolean },
  origin: string | undefined,
): Promise<{ err: Error | null; allow?: boolean }> {
  return new Promise((resolve) => {
    buildCorsOriginCheck(allowedOrigins, opts)(origin, (err, allow) => resolve({ err, allow }));
  });
}

describe('buildCorsOriginCheck — hardening pass (issue #171)', () => {
  const allowed = ['https://dev.landfalls.ai', 'https://api-dev.landfalls.ai'];

  it('allows a request with no Origin header (non-browser/server-to-server callers)', async () => {
    const { err, allow } = await runCheck(allowed, { allowLocalhostInDev: false }, undefined);
    expect(err).toBeNull();
    expect(allow).toBe(true);
  });

  it('allows an origin that exactly matches the allow-list', async () => {
    const { allow } = await runCheck(allowed, { allowLocalhostInDev: false }, 'https://dev.landfalls.ai');
    expect(allow).toBe(true);
  });

  it('declines an origin not in the allow-list — via callback(null, false), not an Error', async () => {
    const { err, allow } = await runCheck(
      allowed,
      { allowLocalhostInDev: false },
      'https://evil.example.com',
    );
    expect(err).toBeNull();
    expect(allow).toBe(false);
  });

  it('allows any localhost origin (any port) when allowLocalhostInDev is true', async () => {
    expect(
      (await runCheck(allowed, { allowLocalhostInDev: true }, 'http://localhost:5173')).allow,
    ).toBe(true);
    expect(
      (await runCheck(allowed, { allowLocalhostInDev: true }, 'http://localhost:5177')).allow,
    ).toBe(true);
    expect(
      (await runCheck(allowed, { allowLocalhostInDev: true }, 'http://127.0.0.1:4000')).allow,
    ).toBe(true);
  });

  it('does NOT allow a localhost origin when allowLocalhostInDev is false (production)', async () => {
    const { allow } = await runCheck(allowed, { allowLocalhostInDev: false }, 'http://localhost:5173');
    expect(allow).toBe(false);
  });

  it('does not allow a non-localhost, non-allow-listed origin even in dev mode', async () => {
    const { allow } = await runCheck(allowed, { allowLocalhostInDev: true }, 'https://evil.example.com');
    expect(allow).toBe(false);
  });
});

describe('buildAllowedOrigins — real 2026-08-21 production bug (a second CloudFront alias for the same SPA was silently CORS-rejected)', () => {
  it('includes webBaseUrl and publicBaseUrl when no additional origins are configured', () => {
    const origins = buildAllowedOrigins({
      webBaseUrl: 'https://dev.landfalls.ai',
      publicBaseUrl: 'https://api-dev.landfalls.ai',
      additionalCorsOrigins: [],
    });
    expect(origins).toEqual(['https://dev.landfalls.ai', 'https://api-dev.landfalls.ai']);
  });

  it('also includes every configured additional origin, normalized to a bare origin', () => {
    const origins = buildAllowedOrigins({
      webBaseUrl: 'https://dev.landfalls.ai',
      publicBaseUrl: 'https://api-dev.landfalls.ai',
      additionalCorsOrigins: ['https://app.landfalls.ai/'],
    });
    expect(origins).toEqual(['https://dev.landfalls.ai', 'https://api-dev.landfalls.ai', 'https://app.landfalls.ai']);
  });

  it('deduplicates when an additional origin repeats webBaseUrl/publicBaseUrl', () => {
    const origins = buildAllowedOrigins({
      webBaseUrl: 'https://dev.landfalls.ai',
      publicBaseUrl: 'https://api-dev.landfalls.ai',
      additionalCorsOrigins: ['https://dev.landfalls.ai'],
    });
    expect(origins).toEqual(['https://dev.landfalls.ai', 'https://api-dev.landfalls.ai']);
  });

  it('the resulting list actually allows a request from an additional origin (the real bug this fixes)', async () => {
    const origins = buildAllowedOrigins({
      webBaseUrl: 'https://dev.landfalls.ai',
      publicBaseUrl: 'https://api-dev.landfalls.ai',
      additionalCorsOrigins: ['https://app.landfalls.ai'],
    });
    const { allow } = await runCheck(origins, { allowLocalhostInDev: false }, 'https://app.landfalls.ai');
    expect(allow).toBe(true);
  });
});

describe('toOrigin', () => {
  it('normalizes a URL with a path to its bare origin', () => {
    expect(toOrigin('https://dev.landfalls.ai/some/path')).toBe('https://dev.landfalls.ai');
  });

  it('preserves a non-default port', () => {
    expect(toOrigin('http://localhost:5173/')).toBe('http://localhost:5173');
  });

  it('returns the input unchanged if it is not a parseable URL', () => {
    expect(toOrigin('not-a-url')).toBe('not-a-url');
  });
});
