import { ENTITY_KINDS, EntityRefSchema, entityKey, isKnownEntityKind, parseEntityKey } from '../src';

describe('EntityRefSchema (feature 20260921-112107)', () => {
  it('accepts kind + id with optional label and one-level relations', () => {
    const ref = { kind: 'cloudfront_distribution', id: 'E123ABC', label: 'checkout CDN', relations: [{ kind: 'service', id: 'checkout' }] };
    expect(EntityRefSchema.parse(ref)).toEqual(ref);
  });
  it('keeps the vocabulary open but insists on a lower-case token kind', () => {
    expect(EntityRefSchema.safeParse({ kind: 'nats_consumer', id: 'orders' }).success).toBe(true);
    expect(EntityRefSchema.safeParse({ kind: 'Service', id: 'x' }).success).toBe(false);
    expect(EntityRefSchema.safeParse({ kind: 'service', id: '' }).success).toBe(false);
    expect(EntityRefSchema.safeParse({ kind: 'service', id: 'x', extra: 1 }).success).toBe(false);
  });
  it('names the known kinds', () => {
    expect(ENTITY_KINDS).toContain('log_group');
    expect(isKnownEntityKind('log_group')).toBe(true);
    expect(isKnownEntityKind('nats_consumer')).toBe(false);
  });
});

describe('entityKey / parseEntityKey', () => {
  it('round-trips and normalises the kind case and the id whitespace', () => {
    expect(entityKey({ kind: 'Log_Group', id: ' /landfall/cloudfront/E123ABC ' })).toBe('log_group:/landfall/cloudfront/E123ABC');
    expect(parseEntityKey('log_group:/landfall/cloudfront/E123ABC')).toEqual({ kind: 'log_group', id: '/landfall/cloudfront/E123ABC' });
  });
  it('splits on the FIRST colon so ids may contain colons (ARNs)', () => {
    const arn = 'arn:aws:cloudfront::123:distribution/E1';
    expect(parseEntityKey(`unknown:${arn}`)).toEqual({ kind: 'unknown', id: arn });
  });
  it('rejects malformed keys', () => {
    expect(parseEntityKey('nokind')).toBeNull();
    expect(parseEntityKey(':id')).toBeNull();
    expect(parseEntityKey('service:')).toBeNull();
    expect(parseEntityKey('Bad Kind:x')).toBeNull();
  });
});
