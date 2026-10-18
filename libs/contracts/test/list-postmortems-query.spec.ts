// list-postmortems-query.spec.ts: the `GET /o/:slug/postmortems` query pages like the
// incident list but takes no `status` or `q`; an unknown key is dropped, not rejected.
import { ListPostmortemsQuerySchema } from '../src/dto/postmortems';

describe('ListPostmortemsQuerySchema', () => {
  it('pages the way the incident list does', () => {
    expect(ListPostmortemsQuerySchema.parse({ limit: '25', cursor: 'abc' })).toEqual({ limit: 25, cursor: 'abc' });
    expect(ListPostmortemsQuerySchema.parse({})).toEqual({});
  });

  it('keeps the incident list bounds on limit and cursor', () => {
    expect(ListPostmortemsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(ListPostmortemsQuerySchema.safeParse({ limit: '201' }).success).toBe(false);
    expect(ListPostmortemsQuerySchema.safeParse({ limit: '1.5' }).success).toBe(false);
    expect(ListPostmortemsQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
  });

  it('drops status and q instead of rejecting them', () => {
    expect(ListPostmortemsQuerySchema.parse({ status: 'open' })).toEqual({});
    expect(ListPostmortemsQuerySchema.parse({ q: 'checkout' })).toEqual({});
    expect(ListPostmortemsQuerySchema.parse({ limit: '10', status: 'all', q: 'x' })).toEqual({ limit: 10 });
  });
});
