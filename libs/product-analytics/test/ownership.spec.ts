// ownership.spec.ts — feature 102, FR-005/FR-023.
//
// Adding server-side emission alongside the browser's created one new way to be
// wrong, and it is a quiet one: an event emitted by both sides does not throw,
// does not fail a build, and produces a chart that looks entirely reasonable
// while being exactly twice its true value. Nobody would notice for months.
//
// So it is asserted here rather than reviewed.
import { EVENT_NAMES, BROWSER_EVENT_NAMES } from '../src/events';
import { SERVER_EVENT_NAMES } from '../src/server-events';
import { EVENT_OWNER, BROWSER_OWNED, SERVER_OWNED } from '../src/ownership';

describe('event ownership (feature 102, research R4)', () => {
  it('every event in the canon has an owner', () => {
    for (const name of EVENT_NAMES) {
      expect(EVENT_OWNER[name]).toBeDefined();
    }
  });

  it('the ownership map has no entry for an event that does not exist', () => {
    const known = new Set<string>(EVENT_NAMES);
    for (const name of Object.keys(EVENT_OWNER)) {
      expect(known.has(name)).toBe(true);
    }
  });

  it('no name appears in both the browser and server canons', () => {
    const browser = new Set<string>(BROWSER_EVENT_NAMES);
    const both = SERVER_EVENT_NAMES.filter((n) => browser.has(n));
    expect(both).toEqual([]);
  });

  it('every browser-canon event is owned by the browser', () => {
    for (const name of BROWSER_EVENT_NAMES) {
      expect(EVENT_OWNER[name]).toBe('browser');
    }
  });

  it('every server-canon event is owned by the server', () => {
    for (const name of SERVER_EVENT_NAMES) {
      expect(EVENT_OWNER[name]).toBe('server');
    }
  });

  it('the derived lists partition the canon exactly', () => {
    expect([...BROWSER_OWNED, ...SERVER_OWNED].sort()).toEqual([...EVENT_NAMES].sort());
  });

  // The five events feature 102 moved. Named individually so that quietly
  // adding one back to a browser canon fails here with an explanation, rather
  // than only failing the generic overlap assertion above.
  it.each([
    'signup.completed',
    'org.created',
    'incident.created',
    'remediation.applied_externally',
    'invite.sent',
  ])('%s is server-owned (moved off the browser by feature 102)', (name) => {
    expect(EVENT_OWNER[name as keyof typeof EVENT_OWNER]).toBe('server');
  });

  // The two events feature 102 deleted as duplicates of `org.created`, plus
  // `onboarding.skipped` (2026-08-17): renamed to `session.resumed` because it
  // fired on every returning-user app load, so its count measured returning
  // sessions, not onboarding abandonment.
  it.each(['onboarding.step_completed', 'onboarding.completed', 'onboarding.skipped'])(
    '%s no longer exists in any canon',
    (name) => {
      expect(EVENT_NAMES as readonly string[]).not.toContain(name);
    },
  );

  // The 2026-08-17 activation events are server-owned by construction.
  it.each(['integration.connected', 'edge_agent.joined'])('%s is server-owned', (name) => {
    expect(EVENT_OWNER[name as keyof typeof EVENT_OWNER]).toBe('server');
  });

  // The guided-demo wizard trio is browser-owned: the wizard's progress as
  // seen from the tab that renders it.
  it.each(['demo.step_completed', 'demo.completed', 'demo.skipped', 'session.resumed'])(
    '%s is browser-owned',
    (name) => {
      expect(EVENT_OWNER[name as keyof typeof EVENT_OWNER]).toBe('browser');
    },
  );
});
