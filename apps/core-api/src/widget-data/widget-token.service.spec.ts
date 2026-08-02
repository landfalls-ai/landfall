// widget-token.service.spec.ts — feature 046, FR-030/FR-035–FR-038, SC-020/SC-022/SC-023.
import { WidgetTokenService, withinScope, WIDGET_TOKEN_TTL_SECONDS } from './widget-token.service';

const SECRET = 'test-widget-signing-secret';
const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

const mint = (svc: WidgetTokenService, over: Partial<Parameters<WidgetTokenService['mint']>[0]> = {}) =>
  svc.mint({
    tenantId: ORG_A,
    integrationId: 'aws',
    connectionId: 'production',
    moduleId: 'mod-1',
    viewerActorId: 'viewer-1',
    resources: ['cloudwatch:getMetricStatistics'],
    ...over,
  });

describe('WidgetTokenService', () => {
  it('refuses to construct without a signing secret — a forgeable capability token is worse than no feature', () => {
    expect(() => new WidgetTokenService('')).toThrow(/non-empty signing secret/);
  });

  it('round-trips its claims', () => {
    const svc = new WidgetTokenService(SECRET);
    const v = svc.verify(mint(svc));
    expect(v).toMatchObject({
      ok: true,
      claims: { tenantId: ORG_A, integrationId: 'aws', connectionId: 'production', viewerActorId: 'viewer-1' },
    });
  });

  it('rejects a tampered payload — the org cannot be swapped by editing the token (SC-022)', () => {
    const svc = new WidgetTokenService(SECRET);
    const token = mint(svc);
    const [prefix, payload, sig] = token.split('.');
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    claims.tenantId = ORG_B;
    const forged = `${prefix}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${sig}`;

    expect(svc.verify(forged)).toEqual({ ok: false, reason: 'bad-signature' });
  });

  it('rejects a token signed with a different key', () => {
    const other = new WidgetTokenService('a-different-secret');
    expect(new WidgetTokenService(SECRET).verify(mint(other))).toEqual({ ok: false, reason: 'bad-signature' });
  });

  it('expires — the token is EPHEMERAL, minted per render (FR-035)', () => {
    let now = 1_700_000_000_000;
    const svc = new WidgetTokenService(SECRET, () => now);
    const token = mint(svc);

    expect(svc.verify(token)).toMatchObject({ ok: true });
    now += (WIDGET_TOKEN_TTL_SECONDS + 1) * 1000;
    expect(svc.verify(token)).toEqual({ ok: false, reason: 'expired' });
  });

  it('is audience-bound: a token for another audience is refused (FR-037)', () => {
    const svc = new WidgetTokenService(SECRET);
    // Forge a correctly-SIGNED token with the wrong audience — the case audience
    // binding exists for is a valid credential from a different family.
    const claims = {
      aud: 'mcp-connector',
      iss: 'landfall',
      exp: Math.floor(Date.now() / 1000) + 300,
      jti: 'x',
      tenantId: ORG_A,
      integrationId: 'aws',
      moduleId: 'm',
      viewerActorId: 'v',
      resources: [],
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const sig = (svc as unknown as { sign(p: string): string }).sign(payload);
    expect(svc.verify(`v1.${payload}.${sig}`)).toEqual({ ok: false, reason: 'wrong-audience' });
  });

  it('rejects malformed input without throwing', () => {
    const svc = new WidgetTokenService(SECRET);
    for (const bad of ['', 'nonsense', 'v1.only-two', 'v2.a.b', 'v1..', 'v1.###.###']) {
      expect(svc.verify(bad).ok).toBe(false);
    }
  });

  it('takes the viewer from the MINT, never from the widget — so a guest gets their own reach (FR-038/SC-023)', () => {
    const svc = new WidgetTokenService(SECRET);
    const creator = svc.verify(mint(svc, { viewerActorId: 'creator' }));
    const guest = svc.verify(mint(svc, { viewerActorId: 'guest' }));
    expect(creator).toMatchObject({ claims: { viewerActorId: 'creator' } });
    expect(guest).toMatchObject({ claims: { viewerActorId: 'guest' } });
  });
});

describe('withinScope', () => {
  const claims = { resources: ['cloudwatch:getMetricStatistics', 'cloudwatch:filterLogEvents'] } as never;

  it('admits exactly what the descriptor declared', () => {
    expect(withinScope(claims, 'cloudwatch', 'getMetricStatistics')).toBe(true);
    expect(withinScope(claims, 'cloudwatch', 'filterLogEvents')).toBe(true);
  });

  it('refuses anything else — no prefix or wildcard rule, because a scope that can be widened by clever naming is not a scope', () => {
    expect(withinScope(claims, 'cloudwatch', 'lookupEvents')).toBe(false);
    expect(withinScope(claims, 'datadog', 'getMetricStatistics')).toBe(false);
    expect(withinScope(claims, 'cloudwatch', 'getMetricStatistics2')).toBe(false);
    expect(withinScope(claims, 'cloudwatch', '*')).toBe(false);
  });
});
