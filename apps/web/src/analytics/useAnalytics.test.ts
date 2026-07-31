// useAnalytics.test.ts — identify(analyticsId) is called exactly once per
// session when useCurrentUser resolves, and is never called with a raw id or
// when analyticsId is absent.
//
// No jsdom/React Testing Library in this repo (apps/web/jest.config.ts), so
// this tests the pure `shouldIdentify` decision the hook's single `useEffect`
// wraps — the same "extract the pure logic, test that" pattern already used
// by apps/web/src/lib/incidentDisplayId.test.ts. Imported from
// identifyDecision.ts directly (NOT from ./useAnalytics), so this test never
// pulls in useCurrentUser -> apps/web/src/api, which uses `import.meta.env`
// and is deliberately excluded from every test in this app.
import { shouldIdentify } from './identifyDecision';

describe('shouldIdentify', () => {
  it('is true exactly once: false before resolution, true on resolution, false again after', () => {
    // Before useCurrentUser resolves.
    expect(shouldIdentify({ available: false, analyticsId: null, alreadyIdentified: false })).toBe(false);

    // The moment it resolves with a real id.
    expect(
      shouldIdentify({ available: true, analyticsId: 'lf_abcdef0123456789', alreadyIdentified: false }),
    ).toBe(true);

    // Once already identified this session, never again — even if the
    // resolved state is re-evaluated (e.g. a query refetch).
    expect(
      shouldIdentify({ available: true, analyticsId: 'lf_abcdef0123456789', alreadyIdentified: true }),
    ).toBe(false);
  });

  it('never fires when analyticsId is absent (no ANALYTICS_ID_SALT configured server-side)', () => {
    expect(shouldIdentify({ available: true, analyticsId: null, alreadyIdentified: false })).toBe(false);
  });

  it('refuses a UUID-shaped id even if one somehow arrived (defense in depth — never a raw id)', () => {
    expect(
      shouldIdentify({
        available: true,
        analyticsId: '8f3c1a2b-4d5e-4f60-9a1b-2c3d4e5f6a7b',
        alreadyIdentified: false,
      }),
    ).toBe(false);
  });

  it('does not fire while unavailable even with a (hypothetically) present id', () => {
    expect(shouldIdentify({ available: false, analyticsId: 'lf_abcdef0123456789', alreadyIdentified: false })).toBe(
      false,
    );
  });
});
