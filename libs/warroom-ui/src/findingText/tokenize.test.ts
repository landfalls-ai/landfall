// tokenize.test.ts — what a finding's text is made of (spec
// 20260929-230000-finding-text-timeline, FR-002, FR-003).
import { clockSeconds, rangeSeconds, tokenize, type TokenKind } from './tokenize';

function kinds(text: string): Array<[TokenKind, string]> {
  return tokenize(text)
    .filter((t) => t.kind !== 'text')
    .map((t) => [t.kind, t.text]);
}

describe('tokenize', () => {
  it('marks the pieces of a real edge error line', () => {
    expect(kinds('First eu-west-1 edge error: 09:23:37Z, 502 Bad Gateway, GET /api/cart, pop DUB56-P2, upstream 10.20.1.11:8080, time_taken 0.007s, detail=OriginConnectError.')).toEqual([
      ['region', 'eu-west-1'],
      ['time', '09:23:37Z'],
      ['status', '502 Bad Gateway'],
      ['endpoint', 'GET /api/cart'],
      ['id', 'DUB56-P2'],
      ['ip', '10.20.1.11:8080'],
      ['duration', '0.007s'],
      ['kv', 'detail=OriginConnectError'],
    ]);
  });

  it('reads spans of time, including across "to" and a dash, with UTC', () => {
    expect(kinds('from 09:13 to 09:22 and 09:23–09:31 UTC')).toEqual([
      ['range', '09:13 to 09:22'],
      ['range', '09:23–09:31 UTC'],
    ]);
  });

  it('never mistakes a percentage, a version or a ratio for a time or an address', () => {
    expect(kinds('5.07% at v2.3.1, pool 19/20')).toEqual([
      ['percent', '5.07%'],
      ['version', 'v2.3.1'],
      ['ratio', '19/20'],
    ]);
    expect(kinds('build 1.2.3.4.5')).toEqual([]);
  });

  it('reads plural and class status codes as statuses, not seconds', () => {
    expect(kinds('origin 502s and 5xx rising, 500s everywhere, 502 errors')).toEqual([
      ['status', '502s'],
      ['status', '5xx'],
      ['status', '500s'],
      ['status', '502'],
    ]);
  });

  it('keeps a metric name whole instead of reading its 5xx', () => {
    expect(kinds('5xxErrorRate rose')).toEqual([['name', '5xxErrorRate']]);
  });

  it('reads key=value fields, quoted values included, and drops trailing punctuation', () => {
    expect(kinds('reason=Target.FailedHealthChecks health_check="GET /healthz" region=eu-west-1.')).toEqual([
      ['kv', 'reason=Target.FailedHealthChecks'],
      ['kv', 'health_check="GET /healthz"'],
      ['kv', 'region=eu-west-1'],
    ]);
  });

  it('marks settings, error codes, paths and URLs', () => {
    expect(kinds('DB_POOL_MAX 0 ENOSPC in /landfall/cloudfront/E123ABC via https://example.com/x')).toEqual([
      ['const', 'DB_POOL_MAX'],
      ['code', 'ENOSPC'],
      ['path', '/landfall/cloudfront/E123ABC'],
      ['url', 'https://example.com/x'],
    ]);
  });

  it('leaves hyphenated words without digits alone', () => {
    expect(kinds('the min-healthy guard and the web-edge origin')).toEqual([]);
  });

  it('rejects impossible clock times', () => {
    expect(kinds('ratio 99:99 at 25:10')).toEqual([]);
  });

  it('gives the text back unchanged when the tokens are joined', () => {
    const s = 'At 09:24:40Z “WARN edge=eu-west-1 pop=DUB56-P2 (upstreams 10.20.1.11:8080)”, done.';
    expect(tokenize(s).map((t) => t.text).join('')).toBe(s);
  });
});

describe('clock helpers', () => {
  it('reads seconds from a time and both ends of a span', () => {
    expect(clockSeconds('09:23:37Z')).toBe(9 * 3600 + 23 * 60 + 37);
    expect(rangeSeconds('09:13 to 09:22')).toEqual([9 * 3600 + 13 * 60, 9 * 3600 + 22 * 60]);
    expect(rangeSeconds('09:13')).toBeNull();
  });
});
