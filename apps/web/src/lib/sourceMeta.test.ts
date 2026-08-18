import { sourceMeta } from './sourceMeta';

describe('sourceMeta (#1045)', () => {
  it('resolves a known source to its display label + glyph', () => {
    expect(sourceMeta('cloudwatch')).toEqual({ id: 'cloudwatch', label: 'AWS CloudWatch', glyph: 'AWS' });
    expect(sourceMeta('datadog')).toEqual({ id: 'datadog', label: 'Datadog', glyph: 'DD' });
    expect(sourceMeta('github')).toEqual({ id: 'github', label: 'GitHub', glyph: 'GH' });
  });

  it('falls back honestly for an unknown-but-present source id', () => {
    expect(sourceMeta('coralogix')).toEqual({ id: 'coralogix', label: 'coralogix', glyph: 'CO' });
  });

  it('returns null for an empty/absent source — nothing renders', () => {
    expect(sourceMeta(undefined)).toBeNull();
    expect(sourceMeta(null)).toBeNull();
    expect(sourceMeta('')).toBeNull();
    expect(sourceMeta('   ')).toBeNull();
  });
});
