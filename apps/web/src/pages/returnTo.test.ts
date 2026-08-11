// Feature 048 — the `returnTo` round trip's guard rail.
//
// `App.tsx`'s route guard sends a signed-out visitor to the onboarding entry
// carrying `?returnTo=<where they were going>`, and `OnboardingFlow` navigates
// there after a successful sign-in. That value arrives IN THE URL, so it is
// attacker-supplied regardless of who authored the link — which makes this
// function the difference between "deep links survive sign-in" and an open
// redirect on the one page guaranteed to be reachable while signed out.
//
// It also enforces a second, non-security property: a session is pinned to
// exactly ONE organization (feature 045), so a link naming org B must not be
// followed after signing in to org A — every request on that page would fail
// and the person would be staring at a broken screen for an org they aren't in.
import { safeReturnTo } from './returnTo';

const ORIGIN = 'https://app.landfalls.ai';

/** Call with a `returnTo` already encoded into a query string. */
function check(returnTo: string | null, enteringSlug = 'acme'): string | null {
  const search = returnTo === null ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
  return safeReturnTo(enteringSlug, search, ORIGIN);
}

describe('safeReturnTo', () => {
  it('returns the destination when it is same-origin and names the org being entered', () => {
    expect(check('/?warroom=1&slug=acme&incident=abc')).toBe(
      '/?warroom=1&slug=acme&incident=abc',
    );
  });

  it('is null when there is no returnTo at all', () => {
    expect(check(null)).toBeNull();
  });

  // ── open-redirect surface ────────────────────────────────────────────────
  it.each([
    ['an absolute URL', 'https://evil.example/?slug=acme'],
    ['a protocol-relative URL', '//evil.example/?slug=acme'],
    ['a backslash-smuggled host', '/\\evil.example/?slug=acme'],
    ['a javascript: URI', 'javascript:alert(1)'],
    ['a bare path with no leading slash', 'evil.example/?slug=acme'],
  ])('refuses %s', (_label, value) => {
    expect(check(value)).toBeNull();
  });

  // ── org-pinning ──────────────────────────────────────────────────────────
  it('refuses a same-origin destination belonging to a DIFFERENT organization', () => {
    expect(check('/?org=1&slug=other')).toBeNull();
  });

  it('refuses a same-origin destination that names no organization', () => {
    expect(check('/somewhere')).toBeNull();
  });

  // ── the `/o/:slug` path routes (048 follow-up) ───────────────────────────
  it('accepts the org dashboard path form when the slug matches', () => {
    expect(check('/o/acme')).toBe('/o/acme');
    expect(check('/o/acme/incidents/abc/share/redeem?ticket=t')).toBe(
      '/o/acme/incidents/abc/share/redeem?ticket=t',
    );
  });

  it('refuses the path form for a different organization', () => {
    expect(check('/o/other')).toBeNull();
  });

  // ── `/cli-auth` is org-agnostic (2026-08-11 stale-token fix) ─────────────
  it('accepts /cli-auth regardless of which org is being entered', () => {
    expect(check('/cli-auth?port=59491&nonce=abc')).toBe('/cli-auth?port=59491&nonce=abc');
  });

  it('accepts /cli-auth even when it names a different org', () => {
    expect(check('/cli-auth?port=59491&nonce=abc&org=other', 'acme')).toBe(
      '/cli-auth?port=59491&nonce=abc&org=other',
    );
  });
});
