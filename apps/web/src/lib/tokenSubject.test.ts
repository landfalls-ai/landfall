import { tokenSubject } from './tokenSubject';

function jwt(payload: Record<string, unknown>): string {
  const b64 = (s: string) => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64('{"alg":"none"}')}.${b64(JSON.stringify(payload))}.sig`;
}

describe('tokenSubject', () => {
  it('reads sub from a well-formed token', () => {
    expect(tokenSubject(jwt({ sub: 'u-dana', tid: 't' }))).toBe('u-dana');
  });
  it('returns null for a missing, malformed or sub-less token', () => {
    expect(tokenSubject(null)).toBeNull();
    expect(tokenSubject('not-a-jwt')).toBeNull();
    expect(tokenSubject(jwt({ tid: 't' }))).toBeNull();
    expect(tokenSubject('a.%%%.b')).toBeNull();
  });
});
