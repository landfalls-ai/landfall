// ContextView.test.tsx — the Context tab (Main-Context Governance; operator
// direction 2026-09-03). `useGovernance` is mocked to a fixed view; the seen
// marker is injected so nothing touches localStorage.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api/governance');
jest.mock('../api/admission');
jest.mock('../api/vetting');
// Feature 20260904-095747 (D2): the role read. Automocked like the rest; the
// admin tests SEED the query cache instead of resolving a fetch, because a
// static render never subscribes a query (nothing fetches, nothing resolves).
jest.mock('../api/me', () => ({
  ...jest.requireActual('../api/me'),
  getMyOrganizations: jest.fn(() => new Promise(() => undefined)),
}));
jest.mock('./useGovernance', () => ({
  ...jest.requireActual('./useGovernance'),
  useGovernance: jest.fn(),
}));

import { useGovernance, type UseGovernance } from './useGovernance';
import { useWarroomStore } from '../warroom/state/warroomStore';
import { ContextView } from './ContextView';
import { markerFor } from './seen';
import { NOW, view } from './fixtures';
import type { IncidentEvent } from '../api/incidents';

const mockedUseGovernance = useGovernance as jest.MockedFunction<typeof useGovernance>;

function hook(over: Partial<UseGovernance> = {}): UseGovernance {
  return {
    view,
    isLoading: false,
    error: null,
    pending: false,
    supportFinding: jest.fn(),
    contestFinding: jest.fn(),
    voteProposal: jest.fn(),
    flagItem: jest.fn(),
    voteOut: jest.fn(),
    keepItem: jest.fn(),
    restoreItem: jest.fn(),
    stage: jest.fn(),
    adminAdmit: jest.fn(),
    demoteClaim: jest.fn(),
    ...over,
  };
}

/** What the shell's `['my-organizations']` query and the admin-only
 * governance-settings read would have put in the cache (feature
 * 20260904-095747, D2). `role` is `membership.role.key`. */
interface Seed {
  role?: 'owner' | 'admin' | 'member' | 'billing_admin' | null;
  adminAdmitEnabled?: boolean;
  /** Feature 20260921-101054 (FR-016): the room's events query, for pinned rows. */
  events?: IncidentEvent[];
  /** 2026-09-28: the claims view's autonomous-mode fact. */
  autonomousOn?: boolean;
}

function render(props: Partial<React.ComponentProps<typeof ContextView>> = {}, seed?: Seed): string {
  const qc = new QueryClient();
  if (seed?.events) qc.setQueryData(['incident-events', 'acme', 'inc-41'], seed.events);
  if (seed?.autonomousOn !== undefined) {
    qc.setQueryData(['claims', 'acme', 'inc-41'], { claims: [], admittedSeqs: [], isAutonomousModeOn: seed.autonomousOn });
  }
  if (seed) {
    qc.setQueryData(['my-organizations'], [{ slug: 'other', name: 'Other', role: 'owner' }, { slug: 'acme', name: 'Acme', role: seed.role ?? null }]);
    if (seed.adminAdmitEnabled !== undefined) {
      qc.setQueryData(['governance-settings', 'acme'], { retractionDeliveryMode: 'urgency-routing', retractionDeliveryModes: [], adminAdmitEnabled: seed.adminAdmitEnabled });
    }
  }
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ContextView slug="acme" incident="inc-41" now={NOW} initialSeen={markerFor(view)} markSeenOnOpen={false} {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedUseGovernance.mockReturnValue(hook());
  useWarroomStore.setState({ selectedGovernanceRef: null });
});

describe('<ContextView>', () => {
  it('shows the status line, gate, the colour legend with counts, the timeline, People and Propose', () => {
    const html = render();
    expect(html).toContain('data-testid="governance-status"');
    expect(html).toContain('2 in context · 2 waiting · 1 removed · changed 10m ago');
    expect(html).toContain('gate on');
    expect(html).toContain('data-testid="context-legend"');
    const tones = [...html.matchAll(/data-tone="([a-z]+)" aria-pressed/g)].map((m) => m[1]);
    expect(tones).toEqual(['entered', 'removed', 'waiting', 'lifecycle']);
    expect(html).toContain('data-testid="context-timeline"');
    expect(html).toContain('data-testid="context-people"');
    expect(html).toContain('data-testid="pull-roster"');
    expect(html).toContain('data-testid="context-propose"');
    expect(html).toContain('data-testid="propose-form"');
  });

  it('opens waiting items by default (they need a vote) and keeps everything else closed', () => {
    const html = render();
    const waiting = view.items.filter((i) => i.state === 'waiting').length;
    expect((html.match(/data-testid="row-detail"/g) ?? []).length).toBe(waiting);
    expect((html.match(/data-expanded="true"/g) ?? []).length).toBe(waiting);
  });

  it('starts with nothing spotlighted and can start on a colour, which dims the other rows', () => {
    expect(render()).toContain('aria-pressed="false" title="Spotlight entered points"');
    const html = render({ initialSpotlight: 'waiting' });
    expect(html).toContain('gov-legend-chip--active');
    expect(html).toContain('data-dim="true"');
    expect(html).toContain('data-entry="waiting"');
    expect(html).toContain('data-entry="entered"');
  });

  it('shows the notification when something changed since the viewer last looked, and nothing when everything was seen', () => {
    const html = render({ initialSeen: { changeSeq: 0, waitingKeys: [] } });
    expect(html).toContain('data-testid="governance-notice"');
    expect(html).toContain('Since you last looked');
    expect(html).toContain('waiting for a vote');
    expect(render()).not.toContain('data-testid="governance-notice"');
  });

  it('renders the gate notice when the gate is not enforcing (FR-003)', () => {
    mockedUseGovernance.mockReturnValue(hook({ view: { ...view, status: { ...view.status, gateMode: 'off' } } }));
    expect(render()).toContain('Admission gate is off');
  });

  it('passes canVote through so inline vote controls are disabled with the reason', () => {
    const html = render({ canVote: false });
    expect((html.match(/title="You are not permitted to vote in this room"/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it('shows the loading and error states', () => {
    mockedUseGovernance.mockReturnValue(hook({ view: undefined, isLoading: true }));
    expect(render()).toContain('Loading the main context');
    mockedUseGovernance.mockReturnValue(hook({ view: undefined, isLoading: false, error: new Error('boom') }));
    expect(render()).toContain('Could not load the main context: boom');
  });

  it('never prints a raw human actor id', () => {
    expect(render()).not.toContain('h-dana');
  });

  // Feature 20260921-101054 (FR-016, T031): a pinned chat row is a lifecycle
  // entry; an un-pinned one is not.
  it('shows a pinned chat message as a timeline entry, and drops it once un-pinned', () => {
    const events: IncidentEvent[] = [
      { seq: 2, type: 'chat.message', actorId: 'u-dana', occurredAt: '2026-09-03T10:05:00.000Z', payload: { text: 'Rollback of origin at 10:02 fixed it', displayName: 'Dana' } },
      { seq: 47, type: 'chat.reaction', actorId: 'u-maya', occurredAt: '2026-09-03T10:52:00.000Z', payload: { targetSeq: 2, kind: 'pin', displayName: 'Maya' } },
    ];
    const html = render({}, { events });
    expect(html).toContain('data-entry="pinned"');
    expect(html).toContain('data-tone="lifecycle"');
    expect(html).toContain('Pinned by Maya: Dana — “Rollback of origin at 10:02 fixed it”');
    // newest first: the pin (seq 47) sits above the restore (seq 45)
    expect(html.indexOf('data-entry="pinned"')).toBeLessThan(html.indexOf('data-entry="restored"'));
    expect(html).not.toContain('u-maya');
    const unpinned = render({}, { events: [...events, { seq: 48, type: 'chat.reaction', actorId: 'u-maya', payload: { targetSeq: 2, kind: 'pin', remove: true } }] });
    expect(unpinned).not.toContain('data-entry="pinned"');
  });
});

describe('<ContextView> — admin Admit (feature 20260904-095747 T026, D2 / FR-007, FR-009, FR-011)', () => {
  const ADMIT = 'data-testid="admin-admit"';

  it('a member never sees Admit, whatever the setting says', () => {
    expect(render({}, { role: 'member', adminAdmitEnabled: true })).not.toContain(ADMIT);
    expect(render({}, { role: 'billing_admin', adminAdmitEnabled: true })).not.toContain(ADMIT);
    expect(render({}, { role: null, adminAdmitEnabled: true })).not.toContain(ADMIT);
    // No role answer at all (the query has not resolved): nothing.
    expect(render()).not.toContain(ADMIT);
  });

  it('an admin with the setting on sees Admit on the waiting FINDING only, disabled until a reason is typed', () => {
    const html = render({}, { role: 'admin', adminAdmitEnabled: true });
    // One waiting finding (seq 7) and one waiting proposal in the fixture; the
    // admin route is a claim route, so exactly one control renders.
    expect((html.match(/data-testid="admin-admit"/g) ?? []).length).toBe(1);
    expect(html).toContain('placeholder="reason to admit (required)"');
    expect(html).toMatch(/<button[^>]*disabled[^>]*title="A reason is required to admit"[^>]*>[^<]*Admit<\/button>/);
    // The finding card carries it; the proposal card does not. (Newest first:
    // the proposal, anchored later, sits ABOVE the finding in the feed.)
    const cardOf = (key: string): string => {
      const start = html.indexOf(`data-item="${key}"`);
      return html.slice(start, html.indexOf('</article>', start));
    };
    expect(cardOf('finding:7')).toContain(ADMIT);
    expect(cardOf('proposal:p-1')).not.toContain(ADMIT);
  });

  it('the owner counts as an admin (the org owner is written as FGA admin)', () => {
    expect(render({}, { role: 'owner', adminAdmitEnabled: true })).toContain(ADMIT);
  });

  it('an admin with the setting off sees nothing', () => {
    expect(render({}, { role: 'admin', adminAdmitEnabled: false })).not.toContain(ADMIT);
    // And with the setting not yet read: still nothing — the setting is read, never assumed.
    expect(render({}, { role: 'admin' })).not.toContain(ADMIT);
  });

  it('the admin sees the ordinary vote controls as well: Admit is an addition, not a replacement', () => {
    const html = render({}, { role: 'admin', adminAdmitEnabled: true });
    expect(html).toContain('✓ Relevant');
    expect(html).toContain('placeholder="reason for your vote (optional)"');
  });
});

// 2026-09-28 (room copy and declare): the default Context tab leads with the
// human corroboration flow. The admin-only autonomous-mode switch sits in a
// Governance settings disclosure, closed by default, at the bottom; while the
// mode is ON, everyone still sees the banner at the top (FR-011).
describe('ContextView — governance settings, out of the default view', () => {
  it('an admin sees no autonomous-mode banner up top while it is off, only the closed disclosure at the bottom', () => {
    const html = render({}, { role: 'admin', autonomousOn: false });
    expect(html).not.toContain('data-testid="autonomous-mode-banner"');
    expect(html).toContain('data-testid="governance-settings"');
    expect(html).toMatch(/<details class="gov-settings" data-testid="governance-settings">/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toContain('Governance settings');
    // The disclosure comes after the propose form: the default view reads
    // vote, then propose, then (collapsed) settings.
    expect(html.indexOf('context-propose')).toBeLessThan(html.indexOf('governance-settings'));
    expect(html).toContain('Turn on autonomous mode');
  });

  it('a member sees neither the switch nor the disclosure', () => {
    const html = render({}, { role: 'member', autonomousOn: false });
    expect(html).not.toContain('governance-settings');
    expect(html).not.toContain('Turn on autonomous mode');
    expect(html).not.toContain('autonomous-mode-banner');
  });

  it('while it is ON, everyone sees the banner at the top (FR-011)', () => {
    const html = render({}, { role: 'member', autonomousOn: true });
    expect(html).toContain('data-testid="autonomous-mode-banner"');
    expect(html).toContain('Autonomous mode is on');
    expect(html.indexOf('autonomous-mode-banner')).toBeLessThan(html.indexOf('context-timeline'));
  });
});
