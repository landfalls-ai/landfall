// list-incidents-query.spec.ts: specs/20261018-ui-overhaul (research R8) and
// its phase 3 review: the `GET /o/:slug/incidents` query. An empty or
// whitespace-only `q` is "no search", not a 400; the other bounds hold.
import { ListIncidentsQuerySchema } from '../src/dto/incidents';

describe('ListIncidentsQuerySchema', () => {
  it('reads an empty or whitespace-only q as no search', () => {
    for (const q of ['', ' ', '   ']) {
      const parsed = ListIncidentsQuerySchema.parse({ q });
      expect(parsed.q).toBeUndefined();
    }
  });

  it('trims q and keeps the text', () => {
    expect(ListIncidentsQuerySchema.parse({ q: '  checkout ' }).q).toBe('checkout');
  });

  it('still bounds q at 120 characters and rejects an unknown view', () => {
    expect(ListIncidentsQuerySchema.parse({ q: 'a'.repeat(120) }).q).toHaveLength(120);
    expect(ListIncidentsQuerySchema.safeParse({ q: 'a'.repeat(121) }).success).toBe(false);
    expect(ListIncidentsQuerySchema.safeParse({ status: 'bogus' }).success).toBe(false);
  });

  it('leaves a request without q or status as it was', () => {
    expect(ListIncidentsQuerySchema.parse({ limit: '25' })).toEqual({ limit: 25 });
  });
});
