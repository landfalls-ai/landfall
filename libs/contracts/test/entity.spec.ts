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
  it('bounds both halves exactly as the schema does, so a parsed key always validates', () => {
    // A pattern-valid kind that is too long used to parse here and then throw
    // on the schema at the end of the request, turning a bad key into a 500.
    const longKind = 'a'.repeat(41);
    expect(EntityRefSchema.safeParse({ kind: longKind, id: 'x' }).success).toBe(false);
    expect(parseEntityKey(`${longKind}:x`)).toBeNull();
    expect(parseEntityKey(`${'a'.repeat(40)}:x`)).toEqual({ kind: 'a'.repeat(40), id: 'x' });
    expect(parseEntityKey(`service:${'x'.repeat(513)}`)).toBeNull();
    // Whatever parses must build a ref the schema accepts.
    for (const key of ['service:checkout', `${'a'.repeat(40)}:x`, `service:${'x'.repeat(512)}`]) {
      const parsed = parseEntityKey(key);
      expect(parsed).not.toBeNull();
      expect(EntityRefSchema.safeParse(parsed).success).toBe(true);
    }
  });
});
