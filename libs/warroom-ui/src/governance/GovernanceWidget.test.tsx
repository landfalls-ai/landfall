// GovernanceWidget.test.tsx — Main-Context Governance T023 / T033 / T055
// (US1 scenario 1, US2 scenario 2, US5; FR-001, FR-003, FR-003a, FR-012),
// re-cut for the tabbed, timeline-first layout (operator feedback 2026-09-03).
//
// `useGovernance` is mocked to return a fixed view so the widget renders
// deterministically; the API modules are mocked so nothing fetches. The seen
// marker is injected through `initialSeen` so no test touches localStorage.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api/governance');
jest.mock('../api/admission');
jest.mock('../api/vetting');
jest.mock('./useGovernance', () => ({
  ...jest.requireActual('./useGovernance'),
  useGovernance: jest.fn(),
}));

import { useGovernance, type UseGovernance } from './useGovernance';
import { useWarroomStore } from '../warroom/state/warroomStore';
import { GovernanceWidget, gateNotice, sectionOf, statusLine } from './GovernanceWidget';
import { markerFor } from './seen';
import { NOW, view } from './fixtures';

const mockedUseGovernance = useGovernance as jest.MockedFunction<typeof useGovernance>;

function hook(over: Partial<UseGovernance> = {}): UseGovernance {
  return {
    view,
    isLoading: false,
    error: null,
    supportFinding: jest.fn(),
    contestFinding: jest.fn(),
    voteProposal: jest.fn(),
    flagItem: jest.fn(),
    voteOut: jest.fn(),
    keepItem: jest.fn(),
    restoreItem: jest.fn(),
    stage: jest.fn(),
    ...over,
  };
}

const seenAll = markerFor(view);

function render(props: Partial<React.ComponentProps<typeof GovernanceWidget>> = {}): string {
  const qc = new QueryClient();
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <GovernanceWidget slug="acme" incident="inc-41" now={NOW} initialSeen={seenAll} {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedUseGovernance.mockReturnValue(hook());
  useWarroomStore.setState({ selectedGovernanceRef: null });
});

describe('statusLine / gateNotice', () => {
  it('reads "N in context · N waiting · N removed · changed <relative>"', () => {
    expect(statusLine(view.status, NOW)).toBe('2 in context · 2 waiting · 1 removed · changed 10m ago');
    expect(statusLine({ ...view.status, lastChangeAt: undefined }, NOW)).toContain('no changes yet');
  });

  it('says in plain words when the gate is off or report-only, and nothing when it is on (FR-003)', () => {
    expect(gateNotice({ gateMode: 'on' })).toBeNull();
    expect(gateNotice({ gateMode: 'off' })).toContain('Admission gate is off: every claim enters the main context immediately');
    expect(gateNotice({ gateMode: 'shadow' })).toContain('report-only: nothing is held');
  });

  it('maps rejected and withdrawn into the not-admitted section', () => {
    expect(sectionOf({ state: 'rejected' })).toBe('not-admitted');
    expect(sectionOf({ state: 'withdrawn' })).toBe('not-admitted');
    expect(sectionOf({ state: 'removed' })).toBe('removed');
  });
});

describe('<GovernanceWidget> header and tabs', () => {
  it('always shows the counts, the waiting badge and the gate, above the tab bar (FR-001, FR-003a)', () => {
    const html = render();
    expect(html).toContain('data-testid="governance-status"');
    expect(html).toContain('2 in context · 2 waiting · 1 removed · changed 10m ago');
    expect(html).toContain('2 waiting');
    expect(html).toContain('gate on');
    expect(html).not.toContain('data-testid="gate-notice"');
    expect(html.indexOf('data-testid="governance-status"')).toBeLessThan(html.indexOf('data-testid="governance-tabs"'));
    const tabs = [...html.matchAll(/data-tab="([a-z]+)"/g)].map((m) => m[1]);
    expect(tabs).toEqual(['timeline', 'context', 'people', 'propose']);
  });

  it('opens on the Timeline tab: the strip plus a compact transition list, and no item text (default view is the timeline)', () => {
    const html = render();
    expect(html).toContain('aria-selected="true" data-tab="timeline"');
    expect(html).toContain('data-testid="tab-timeline"');
    expect(html).toContain('data-testid="timeline-strip"');
    expect(html).toContain('data-testid="transition-list"');
    expect(html).not.toContain('data-testid="tab-context"');
    expect(html).not.toContain('data-item=');
    // Newest first in the list.
    const seqs = [...html.slice(html.indexOf('data-testid="transition-list"')).matchAll(/<li[^>]*data-seq="(\d+)"/g)].map((m) => Number(m[1]));
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
    expect(seqs.length).toBe(view.transitions.length);
  });

  it('shows the waiting count on the Context tab', () => {
    const html = render();
    const tab = html.slice(html.indexOf('data-tab="context"'), html.indexOf('data-tab="people"'));
    expect(tab).toContain('>2<');
  });

  it('renders the gate notice when the gate is off or report-only (FR-003)', () => {
    mockedUseGovernance.mockReturnValue(hook({ view: { ...view, status: { ...view.status, gateMode: 'off' } } }));
    expect(render()).toContain('Admission gate is off');
    mockedUseGovernance.mockReturnValue(hook({ view: { ...view, status: { ...view.status, gateMode: 'shadow' } } }));
    const html = render();
    expect(html).toContain('report-only: nothing is held');
    expect(html).toContain('gate report-only');
  });
});

describe('<GovernanceWidget> Context tab', () => {
  it('shows every section as compact rows, findings and proposals interleaved in one kind-labeled waiting list (US1 scenario 1)', () => {
    const html = render({ initialTab: 'context' });
    expect(html).toContain('data-testid="tab-context"');
    for (const s of ['Waiting to join', 'In context', 'Removed', 'Not admitted']) expect(html).toContain(s);
    const waiting = html.slice(html.indexOf('data-section="waiting"'), html.indexOf('data-section="in-context"'));
    const kinds = [...waiting.matchAll(/data-item="(finding|proposal):/g)].map((m) => m[1]);
    expect(kinds).toEqual(['finding', 'proposal']);
    expect(waiting).toContain('origin latency rose');
    expect(waiting).toContain('1 for · 0 against');
    // Compact: the proposer line and stated confidence live behind the chevron.
    expect(waiting).not.toContain('stated 0.7');
    expect(waiting).not.toContain('data-testid="row-detail"');
    expect(waiting).toContain('✓ Relevant');
    expect(waiting).toContain('✓ Support');
  });

  it('lists rejected and withdrawn items under Not admitted, with a withdrawn count and no withdrawn content (T033)', () => {
    const html = render({ initialTab: 'context' });
    const section = html.slice(html.indexOf('data-section="not-admitted"'));
    expect(section).toContain('cdn-edge-9 is implicated');
    expect(section).toContain('>rejected<'.replace('>rejected<', 'data-state="rejected"'));
    // The vote reason is detail, behind the chevron, so it is not on the compact row.
    expect(section).not.toContain('edge-9 was not serving');
    expect(section).toContain('withdrawn by Dana Ops at 10:45Z');
    expect(section).toContain('data-testid="withdrawn-count"');
    expect(section).toContain('1 withdrawn · content not shown');
    expect(html).not.toContain('finding 11');
  });

  it('passes canVote through so every inline vote control is disabled with the reason', () => {
    const html = render({ initialTab: 'context', canVote: false });
    expect((html.match(/title="You are not permitted to vote in this room"/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
});

describe('<GovernanceWidget> notification (operator ask 2026-09-03)', () => {
  it('shows a banner and a dot on the Context tab when something entered, was removed or is newly waiting since the viewer last looked', () => {
    const html = render({ initialSeen: { changeSeq: 0, waitingKeys: [] } });
    expect(html).toContain('data-testid="governance-notice"');
    expect(html).toContain('waiting for a vote');
    expect(html).toContain('entered the main context');
    expect(html).toContain('data-testid="unseen-dot"');
    expect(html).toContain('>Review<');
    expect(html).toContain('>Dismiss<');
  });

  it('shows nothing when everything in the view has been seen, and nothing on a first visit', () => {
    expect(render({ initialSeen: seenAll })).not.toContain('data-testid="governance-notice"');
    expect(render({ initialSeen: null })).not.toContain('data-testid="governance-notice"');
  });
});

describe('<GovernanceWidget> other tabs and states', () => {
  it('mounts the timeline strip wired to the store’s selection (T055)', () => {
    const html = render();
    expect((html.match(/<button[^>]*data-transition=/g) ?? []).length).toBe(6);
    expect(useWarroomStore.getState().selectedGovernanceRef).toBeNull();
    useWarroomStore.getState().setSelectedGovernanceRef({ kind: 'finding', seq: 3 });
    expect(useWarroomStore.getState().selectedGovernanceRef).toEqual({ kind: 'finding', seq: 3 });
    useWarroomStore.getState().setSelectedGovernanceRef(null);
  });

  it('People shows the pull roster; Propose shows the form with statement, claim class and confidence', () => {
    expect(render({ initialTab: 'people' })).toContain('data-testid="pull-roster"');
    const html = render({ initialTab: 'propose' });
    expect(html).toContain('data-testid="propose-form"');
    expect(html).toContain('aria-label="Claim class"');
    expect(html).toContain('<option value="observation"');
    expect(html).toContain('<option value="directive"');
    expect(html).toContain('confidence 0–1');
  });

  it('shows the loading and error states from the hook', () => {
    mockedUseGovernance.mockReturnValue(hook({ view: undefined, isLoading: true }));
    expect(render()).toContain('Loading the main context');
    mockedUseGovernance.mockReturnValue(hook({ view: undefined, isLoading: false, error: new Error('boom') }));
    expect(render()).toContain('Could not load the main context: boom');
    mockedUseGovernance.mockReturnValue(hook({ error: new Error('reason required') }));
    expect(render()).toContain('reason required');
  });

  it('never prints a raw human actor id', () => {
    expect(render({ initialTab: 'context' })).not.toContain('h-dana');
  });
});
