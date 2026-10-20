// ContextView.test.tsx — the Context tab as a Ledger (spec
// 20260929-201526-context-ledger-timeline). `useGovernance` is mocked to a
// fixed view; queries the view reads are seeded into the cache; the seen
// marker is injected so nothing touches localStorage. The repo renders to a
// string (no jsdom), so these check what a person sees on arrival.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api/governance');
jest.mock('../api/admission');
jest.mock('../api/vetting');
jest.mock('../api/me', () => ({
  ...jest.requireActual('../api/me'),
  getMyOrganizations: jest.fn(() => new Promise(() => undefined)),
}));
jest.mock('./useGovernance', () => ({
  ...jest.requireActual('./useGovernance'),
  useGovernance: jest.fn(),
}));

import { useGovernance, type UseGovernance } from './useGovernance';
import { ContextView } from './ContextView';
import { TIME_COLUMN_HEADER } from './LedgerView';
import { markerFor } from './seen';
import { NOW, view } from './fixtures';
import type { IncidentEvent } from '../api/incidents';
import type { AwaitedVote, ContextItemVetting } from '../api/vetting';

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
    challenge: jest.fn(),
    ...over,
  };
}

interface Seed {
  role?: 'owner' | 'admin' | 'member' | 'billing_admin' | null;
  adminAdmitEnabled?: boolean;
  events?: IncidentEvent[];
  autonomousOn?: boolean;
  awaited?: number[];
  vetting?: ContextItemVetting[];
}

function awaited(claimSeq: number): AwaitedVote {
  return { claimSeq, class: 'observation', statement: '', authoredBy: 'Dana Ops', authorIsAgent: false, at: NOW, positionsSoFar: 1, stale: false };
}

function render(props: Partial<React.ComponentProps<typeof ContextView>> = {}, seed: Seed = {}): string {
  const qc = new QueryClient();
  if (seed.events) qc.setQueryData(['incident-events', 'acme', 'inc-41'], seed.events);
  if (seed.autonomousOn !== undefined) qc.setQueryData(['claims', 'acme', 'inc-41'], { claims: [], admittedSeqs: [], isAutonomousModeOn: seed.autonomousOn });
  if (seed.awaited) {
    qc.setQueryData(['vetting-attention', 'acme', 'inc-41'], {
      participant: { displayName: 'Sam' },
      votesAwaited: seed.awaited.map(awaited),
      flaggedOwnContext: [],
      expiringClaims: [],
      counts: { votesAwaited: seed.awaited.length, flaggedOwnContext: 0, expiringClaims: 0, total: seed.awaited.length },
      incidentOpen: true,
    });
  }
  if (seed.vetting) qc.setQueryData(['vetting', 'acme', 'inc-41'], { items: seed.vetting, quarantinedSeqs: [], incidentOpen: true });
  if (seed.role !== undefined || seed.adminAdmitEnabled !== undefined) {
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

/** The markup of one ledger row, from its `<li>` to the next row's. */
function rowOf(html: string, key: string): string {
  const start = html.indexOf(`data-item="${key}"`);
  const next = html.indexOf('<li class="gov-line', start + 1);
  return html.slice(start, next < 0 ? undefined : next);
}

beforeEach(() => mockedUseGovernance.mockReturnValue(hook()));

describe('<ContextView> as a Ledger', () => {
  it('leads with one header line: how many agents are up to date, and Propose (FR-021, T045)', () => {
    const html = render();
    // T045: the counts line repeated the filter chips below it, so it is gone; the zone is the time column's
    // visible header (a tooltip is unreachable by keyboard and touch), and no tooltip repeats it.
    expect(html).not.toContain('data-testid="governance-status"');
    expect(html).not.toMatch(/in context · <b>/);
    expect(html).not.toContain('times in UTC');
    expect(html).not.toContain('Times are in UTC');
    expect(html).not.toContain('gov-time-tip');
    expect(TIME_COLUMN_HEADER).toBe('Time (UTC)');
    expect(html).toContain(`data-testid="context-timeline-head">${TIME_COLUMN_HEADER}<`);
    expect(html.indexOf('context-timeline-head')).toBeLessThan(html.indexOf('data-testid="context-timeline"'));
    // Dana is current, Vic is behind, Sam has no agent: 1 of 2.
    expect(html).toContain('1 of 2 agents up to date');
    expect(html).toContain('+ Propose');
    // The roster and the composer are closed until asked for.
    expect(html).not.toContain('data-testid="pull-roster"');
    expect(html).not.toContain('data-testid="propose-form"');
    // No colour legend any more; filter chips with counts instead (FR-025).
    expect(html).not.toContain('context-legend');
    expect(html).toMatch(/data-filter="all"[^>]*>All<span class="gov-chip-count">8<\/span>/);
    expect(html).toMatch(/data-filter="removed"[^>]*>Removed<span class="gov-chip-count">2<\/span>/);
  });

  it('lists one row per item, oldest first, with stages, withdrawals and quiet gaps (FR-001, FR-004)', () => {
    const html = render();
    expect((html.match(/<li class="gov-line[^"]*" data-item=/g) ?? []).length).toBe(8);
    const order = ['finding:3', 'finding:7', 'finding:25', 'finding:5', 'finding:12', 'proposal:p-1', 'proposal:p-0', 'proposal:p-9'].map((k) => html.indexOf(`data-item="${k}"`));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('Incident declared');
    expect(html).toContain('data-line="withdrawn"');
    expect(html).toContain('withdrew a finding. Its text is not kept.');
    expect(html).toContain('30 min quiet');
  });

  it('says who proposed, who voted and what happened, on the collapsed row (FR-002, SC-001)', () => {
    const html = render();
    expect(rowOf(html, 'finding:25')).toContain('Proposed by Dana Ops. For: Vic Guest. Accepted 10:30.');
    expect(rowOf(html, 'finding:3')).toContain('restored 10:50');
    expect(rowOf(html, 'finding:5')).toContain('Proposed by Vic Guest’s Codex.');
    expect(rowOf(html, 'finding:5')).toContain('removed 10:42');
    expect(rowOf(html, 'finding:12')).toContain('marked invalid 10:14');
    expect(rowOf(html, 'proposal:p-9')).toContain('not accepted');
    expect(rowOf(html, 'proposal:p-1')).toContain('Proposed by Beacon.');
    // Every item row is a closed disclosure by default when nobody is known.
    expect(html).not.toContain('data-testid="row-detail"');
  });

  it('opens a row in place to its whole story, each vote once (FR-008 to FR-011)', () => {
    const html = render({ initialOpen: ['finding:3'] });
    const row = rowOf(html, 'finding:3');
    expect(row).toContain('aria-expanded="true"');
    expect(row).toContain('data-testid="row-detail"');
    expect(row).toContain('data-testid="item-story"');
    expect(row).toContain('Accepted into context');
    expect(row).toContain('Removed from context');
    expect(row).toContain('restored it');
    expect(row).toContain('partially right after all');
    expect((row.match(/voted to remove it/g) ?? []).length).toBe(2);
    // No third level: nothing inside the story expands.
    expect(row.slice(row.indexOf('item-story'))).not.toMatch(/aria-expanded="(true|false)"[^>]*>[^<]*Positions/);
  });

  it('puts what needs the viewer at the top and opens those rows (FR-024, FR-008)', () => {
    const html = render({ viewerHumanActorId: 'h-sam' }, { awaited: [7] });
    expect(html).toContain('data-testid="needs-you"');
    expect(html.indexOf('needs-you')).toBeLessThan(html.indexOf('context-timeline'));
    // The awaited finding and the proposal Sam has not voted on.
    const strip = html.slice(html.indexOf('data-testid="needs-you"'), html.indexOf('context-timeline'));
    expect(strip).toContain('data-needs-item="finding:7"');
    expect(strip).toContain('data-needs-item="proposal:p-1"');
    expect(strip).toContain('Needs 1 more person other than Dana Ops');
    expect(rowOf(html, 'finding:7')).toContain('data-testid="row-detail"');
    expect(rowOf(html, 'finding:7')).toContain('Needs your vote');
  });

  it('shows no strip when the host does not know the viewer (review finding 8)', () => {
    expect(render({}, { awaited: [7] })).not.toContain('data-testid="needs-you"');
  });

  it('filters to one kind of item, hiding dividers and quiet gaps (FR-025)', () => {
    const html = render({ initialFilter: 'removed' });
    expect((html.match(/<li class="gov-line[^"]*" data-item=/g) ?? []).length).toBe(2);
    expect(html).not.toContain('Incident declared');
    expect(html).not.toContain('min quiet');
  });

  it('tells the viewer what changed since they last looked, and nothing when all was seen (FR-023)', () => {
    expect(render()).not.toContain('data-testid="governance-notice"');
    const html = render({ initialSeen: { changeSeq: 0, waitingKeys: [] } });
    expect(html).toContain('data-testid="governance-notice"');
    expect(html).toContain('Since you last looked:');
  });

  it('explains the gate only when it is not holding anything (FR-026)', () => {
    expect(render()).not.toContain('data-testid="gate-notice"');
    mockedUseGovernance.mockReturnValue(hook({ view: { ...view, status: { ...view.status, gateMode: 'off' } } }));
    expect(render()).toContain('The admission gate is off');
    mockedUseGovernance.mockReturnValue(hook({ view: { ...view, status: { ...view.status, gateMode: 'shadow' } } }));
    expect(render()).toContain('report-only');
  });

  it('disables every control, saying why, when the viewer may not vote (FR-020)', () => {
    const html = render({ canVote: false, initialOpen: ['finding:7', 'finding:25', 'finding:5'] });
    expect((html.match(/title="You are not permitted to vote in this room"/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  // landfalls-ai/landfall#2408: the room page hands a viewer `canVote` false and `canPropose` false.
  it('offers no Propose to a viewer, and still lists every item, with the votes disabled and saying why', () => {
    const html = render({ canVote: false, canPropose: false, initialOpen: ['finding:7', 'finding:25', 'finding:5'] });
    expect(html).not.toContain('+ Propose');
    expect(html).not.toContain('data-testid="context-propose"');
    expect(html).toContain('data-testid="context-view"');
    expect((html.match(/title="You are not permitted to vote in this room"/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it('keeps Propose when only voting is off, as in the Edge panel for a guest (canPropose defaults on)', () => {
    expect(render({ canVote: false })).toContain('+ Propose');
    expect(render({})).toContain('+ Propose');
  });

  it('shows the loading and error states', () => {
    mockedUseGovernance.mockReturnValue(hook({ view: undefined, isLoading: true }));
    expect(render()).toContain('Loading the shared context');
    mockedUseGovernance.mockReturnValue(hook({ view: undefined, isLoading: false, error: new Error('boom') }));
    expect(render()).toContain('Could not load the shared context: boom');
  });

  it('never prints a raw human actor id', () => {
    const html = render({ initialOpen: ['finding:3', 'finding:25', 'finding:5'] });
    expect(html).not.toContain('h-dana');
    expect(html).not.toContain('h-vic');
  });

  it('shows a pinned chat message as a thin line in time order, and drops it once un-pinned', () => {
    const events: IncidentEvent[] = [
      { seq: 2, type: 'chat.message', actorId: 'u-dana', occurredAt: '2026-09-03T10:05:00.000Z', payload: { text: 'Rollback of origin at 10:02 fixed it', displayName: 'Dana' } },
      { seq: 47, type: 'chat.reaction', actorId: 'u-maya', occurredAt: '2026-09-03T10:52:00.000Z', payload: { targetSeq: 2, kind: 'pin', displayName: 'Maya' } },
    ];
    const html = render({}, { events });
    expect(html).toContain('data-line="pin"');
    expect(html).toContain('Maya pinned Dana’s message: “Rollback of origin at 10:02 fixed it”');
    // Oldest first: the pin (10:52) sits after the last item.
    expect(html.indexOf('data-line="pin"')).toBeGreaterThan(html.indexOf('data-item="proposal:p-9"'));
    expect(html).not.toContain('u-maya');
    const unpinned = render({}, { events: [...events, { seq: 48, type: 'chat.reaction', actorId: 'u-maya', payload: { targetSeq: 2, kind: 'pin', remove: true } }] });
    expect(unpinned).not.toContain('data-line="pin"');
  });

  it('shows an open challenge with its counts, Keep and "Vote to remove…" (FR-017)', () => {
    const challenge: ContextItemVetting = {
      targetSeq: 25,
      targetKind: 'finding' as ContextItemVetting['targetKind'],
      poster: { humanActorId: 'h-dana', agentInstanceId: '' },
      state: 'flagged',
      tally: { targetSeq: 25, concur: 1, dissent: 0, net: 1 } as ContextItemVetting['tally'],
      flags: [{ reason: 'origin-b resolves now', actor: { humanActorId: 'h-vic', agentInstanceId: '', displayName: 'Vic Guest', kind: 'guest' }, selfRetraction: false, at: '2026-09-03T10:55:00.000Z' }],
      votes: [],
      history: [],
    };
    const row = rowOf(render({ initialOpen: ['finding:25'] }, { vetting: [challenge] }), 'finding:25');
    expect(row).toContain('data-testid="open-challenge"');
    expect(row).toContain('Challenged by Vic Guest at 10:55: “origin-b resolves now”');
    expect(row).toContain('1 to remove · 0 to keep');
    expect(row).toContain('>Keep<');
    expect(row).toContain('Vote to remove…');
    expect(row).not.toContain('Challenge…');
  });

  it('offers "Challenge…" and not four always-on controls on an item in context (FR-016)', () => {
    const row = rowOf(render({ initialOpen: ['finding:25'] }), 'finding:25');
    expect(row).toContain('Challenge…');
    expect(row).not.toContain('Flag');
    expect(row).not.toContain('Mark invalid now');
    expect(row).not.toContain('placeholder=');
  });

  it('offers "Copy link" only when the host can give one (FR-019)', () => {
    expect(rowOf(render({ initialOpen: ['finding:25'] }), 'finding:25')).not.toContain('Copy link');
    const html = render({ initialOpen: ['finding:25'], itemLink: () => 'https://app.landfalls.ai/?context=1&item=finding-25' });
    expect(rowOf(html, 'finding:25')).toContain('Copy link');
  });
});

describe('<ContextView> admin admit (feature 20260904-095747 D2)', () => {
  const ADMIT = 'Admit now…';
  const open = { initialOpen: ['finding:7', 'proposal:p-1'] };

  it('a member never sees it, whatever the setting says', () => {
    expect(render(open, { role: 'member', adminAdmitEnabled: true })).not.toContain(ADMIT);
    expect(render(open, { role: null, adminAdmitEnabled: true })).not.toContain(ADMIT);
    expect(render(open)).not.toContain(ADMIT);
  });

  it('an admin with the setting on sees it on the waiting finding only', () => {
    const html = render(open, { role: 'admin', adminAdmitEnabled: true });
    expect(rowOf(html, 'finding:7')).toContain(ADMIT);
    expect(rowOf(html, 'proposal:p-1')).not.toContain(ADMIT);
    // In addition to the ordinary vote, not instead of it.
    expect(rowOf(html, 'finding:7')).toContain('✓ Relevant');
  });

  it('the owner counts as an admin; the setting off (or unread) shows nothing', () => {
    expect(render(open, { role: 'owner', adminAdmitEnabled: true })).toContain(ADMIT);
    expect(render(open, { role: 'admin', adminAdmitEnabled: false })).not.toContain(ADMIT);
    expect(render(open, { role: 'admin' })).not.toContain(ADMIT);
  });
});

describe('<ContextView> governance settings, out of the default view', () => {
  it('an admin sees only the closed disclosure at the bottom while autonomous mode is off', () => {
    const html = render({}, { role: 'admin', autonomousOn: false });
    expect(html).not.toContain('data-testid="autonomous-mode-banner"');
    expect(html).toMatch(/<details class="gov-settings" data-testid="governance-settings">/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html.indexOf('context-timeline')).toBeLessThan(html.indexOf('governance-settings'));
  });

  it('a member sees neither the switch nor the disclosure', () => {
    const html = render({}, { role: 'member', autonomousOn: false });
    expect(html).not.toContain('governance-settings');
    expect(html).not.toContain('Turn on autonomous mode');
  });

  it('while it is on, everyone sees the banner above the ledger (FR-026)', () => {
    const html = render({}, { role: 'member', autonomousOn: true });
    expect(html).toContain('data-testid="autonomous-mode-banner"');
    expect(html.indexOf('autonomous-mode-banner')).toBeLessThan(html.indexOf('context-timeline'));
  });
});
