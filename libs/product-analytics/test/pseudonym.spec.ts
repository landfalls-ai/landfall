// pseudonym.spec.ts — feature 102, research R3.
//
// This test exists because of a failure that would be invisible: if the server
// derived the analytics identifier even slightly differently from what
// `GET /me` hands the browser, the same human would become two people in
// analytics, and every funnel spanning a browser event and a server event would
// break without anything erroring.
//
// So the format is pinned here, by value, not described in a comment.
import { createHmac } from 'node:crypto';
import { derivePseudonym } from '../src/pseudonym';

const SALT = 'test-salt-not-a-real-one';
const USER = '11111111-2222-3333-4444-555555555555';

describe('derivePseudonym', () => {
  it('is `lf_` followed by exactly 16 hex characters', () => {
    const id = derivePseudonym(SALT, USER)!;
    expect(id).toMatch(/^lf_[0-9a-f]{16}$/);
  });

  it('matches the documented derivation exactly', () => {
    // Recomputed independently here rather than copied from the implementation:
    // if someone changes the message string or the slice, this fails.
    const expected =
      'lf_' +
      createHmac('sha256', SALT).update(`user:${USER}`).digest('hex').slice(0, 16);
    expect(derivePseudonym(SALT, USER)).toBe(expected);
  });

  it('is stable across calls for the same user and salt', () => {
    expect(derivePseudonym(SALT, USER)).toBe(derivePseudonym(SALT, USER));
  });

  it('differs for different users under the same salt', () => {
    expect(derivePseudonym(SALT, 'user-a')).not.toBe(derivePseudonym(SALT, 'user-b'));
  });

  it('differs for the same user under a different salt', () => {
    expect(derivePseudonym('salt-one', USER)).not.toBe(derivePseudonym('salt-two', USER));
  });

  it('returns undefined when no salt is configured, rather than a placeholder', () => {
    // A shared placeholder would merge every developer, and every user of a
    // deployment that forgot the salt, into one analytics person. Undefined
    // forces the caller to omit the identifier entirely.
    expect(derivePseudonym(undefined, USER)).toBeUndefined();
    expect(derivePseudonym('', USER)).toBeUndefined();
  });

  it('does not contain the raw user id', () => {
    expect(derivePseudonym(SALT, USER)).not.toContain(USER);
  });
});
