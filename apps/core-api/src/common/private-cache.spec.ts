import { HEADERS_METADATA } from '@nestjs/common/constants';
import { MetricsController } from '../metrics/metrics.controller';
import { SloController } from '../slo/slo.controller';
import { MeController } from '../onboarding/me.controller';
import { privateCache } from './private-cache';

type HeaderEntry = { name: string; value: string };

function headersOf(target: object, method: string): Record<string, string> {
  const entries: HeaderEntry[] = Reflect.getMetadata(HEADERS_METADATA, (target as { [k: string]: unknown })[method] as object) ?? [];
  return Object.fromEntries(entries.map((e) => [e.name, e.value]));
}

describe('privateCache', () => {
  class Sample {
    @privateCache(30, 60)
    read(): string {
      return 'x';
    }
  }

  it('marks the response private, per-token and revalidatable', () => {
    expect(headersOf(Sample.prototype, 'read')).toEqual({
      'Cache-Control': 'private, max-age=30, stale-while-revalidate=60',
      Vary: 'Authorization',
    });
  });
});

describe('which reads are cacheable', () => {
  it.each([
    ['org metrics', MetricsController.prototype, 'metrics'],
    ['SLO definitions list', SloController.prototype, 'list'],
    ['my organizations', MeController.prototype, 'listOrganizations'],
  ])('%s is private and varies by token', (_name, proto, method) => {
    const h = headersOf(proto, method);
    expect(h['Cache-Control']).toMatch(/^private, max-age=\d+, stale-while-revalidate=\d+$/);
    expect(h.Vary).toBe('Authorization');
  });

  it.each([
    ['my profile (a profile edit re-reads it)', MeController.prototype, 'get'],
    ['SLO burn rate (polled every 30 s)', SloController.prototype, 'burnRate'],
  ])('%s is NOT cached by the browser', (_name, proto, method) => {
    expect(headersOf(proto, method)['Cache-Control']).toBeUndefined();
  });
});
