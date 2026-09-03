// GovernanceWidget.test.tsx — Main-Context Governance T023 / T033 / T055
// (US1 scenario 1, US2 scenario 2, US5; FR-001, FR-003, FR-003a, FR-012).
//
// `useGovernance` is mocked to return a fixed view so the widget renders
// deterministically; the API modules are mocked so nothing fetches.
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

function render(props: Partial<React.ComponentProps<typeof GovernanceWidget>> = {}): string {
  const qc = new QueryClient();
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <GovernanceWidget slug="acme" incident="inc-41" now={NOW} {...props} />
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
    expect(statusLine(view.status, NOW)).toBe('Main context · 2 in context · 2 waiting · 1 removed · changed 10m ago');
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

describe('<GovernanceWidget>', () => {
  it('shows the status line, the waiting count and every section without any click (US1 scenario 1)', () => {
    const html = render();
    expect(html).toContain('data-testid="governance-status"');
    expect(html).toContain('2 in context · 2 waiting · 1 removed · changed 10m ago');
    expect(html).toContain('2 waiting');
    expect(html).not.toContain('data-testid="gate-notice"');
    expect(html).toContain('Waiting to join');
    expect(html).toContain('In context');
    expect(html).toContain('Removed');
    expect(html).toContain('Not admitted');
    // Waiting rows are open by default, with proposer, confidence and tally visible.
    expect(html).toContain('data-section="waiting"');
    expect(html).toContain('origin latency rose');
    expect(html).toContain('stated 0.7');
    expect(html).toContain('1 for · 0 against');
    expect(html).toContain('Beacon (agent) via Claude Code');
  });

  it('interleaves findings and proposals in one kind-labeled waiting list', () => {
    const html = render();
    const waiting = html.slice(html.indexOf('data-section="waiting"'), html.indexOf('data-section="in-context"'));
    const kinds = [...waiting.matchAll(/data-item="(finding|proposal):/g)].map((m) => m[1]);
    expect(kinds).toEqual(['finding', 'proposal']);
  });

  it('renders the gate notice when the gate is off or report-only (FR-003)', () => {
    mockedUseGovernance.mockReturnValue(hook({ view: { ...view, status: { ...view.status, gateMode: 'off' } } }));
    expect(render()).toContain('Admission gate is off');
    mockedUseGovernance.mockReturnValue(hook({ view: { ...view, status: { ...view.status, gateMode: 'shadow' } } }));
    const html = render();
    expect(html).toContain('report-only: nothing is held');
    expect(html).toContain('gate report-only');
  });

  it('mounts the timeline strip between the status line and the sections, wired to the store’s selection (T055)', () => {
    const html = render();
    expect(html.indexOf('data-testid="governance-status"')).toBeLessThan(html.indexOf('data-testid="timeline-strip"'));
    expect(html.indexOf('data-testid="timeline-strip"')).toBeLessThan(html.indexOf('data-section="waiting"'));
    // Item points render as buttons (selectable) because the widget passes
    // `onSelect`; the pressed state for a given selection is TimelineStrip's
    // own contract (TimelineStrip.test.tsx). A static server render reads the
    // store's INITIAL state (zustand 5 `getInitialState` server snapshot), so
    // the field itself is asserted on the store rather than through markup.
    expect((html.match(/<button[^>]*data-transition=/g) ?? []).length).toBe(6);
    expect(useWarroomStore.getState().selectedGovernanceRef).toBeNull();
    useWarroomStore.getState().setSelectedGovernanceRef({ kind: 'finding', seq: 3 });
    expect(useWarroomStore.getState().selectedGovernanceRef).toEqual({ kind: 'finding', seq: 3 });
    useWarroomStore.getState().setSelectedGovernanceRef(null);
    expect(useWarroomStore.getState().selectedGovernanceRef).toBeNull();
  });

  it('starts with Removed open (US4 scenario 1) and Not admitted collapsed, and never collapses the status line or the waiting count', () => {
    const html = render();
    expect(html).toContain('data-testid="removal-summary"');
    expect(html).toContain('flagged by <b>Vic Guest (guest)</b>');
    expect(html).not.toContain('data-testid="withdrawn-count"');
    expect(html).not.toContain('>rejected<');
    // The counts stay on the collapsed header.
    expect(html).toContain('Not admitted');
    expect(html).toContain('2 waiting');
    // A viewer can start with more collapsed; the status line stays.
    const narrow = render({ defaultCollapsed: ['waiting', 'in-context', 'removed', 'not-admitted', 'propose', 'roster'] });
    expect(narrow).toContain('2 in context · 2 waiting · 1 removed · changed 10m ago');
    expect(narrow).toContain('data-testid="timeline-strip"');
    expect(narrow).not.toContain('data-item=');
    expect(narrow).not.toContain('data-testid="propose-form"');
    expect(narrow).not.toContain('data-testid="pull-roster"');
  });

  it('lists rejected and withdrawn items under Not admitted, with a withdrawn count and no withdrawn content (T033)', () => {
    const html = render({ defaultCollapsed: [] });
    const section = html.slice(html.indexOf('data-section="not-admitted"'), html.indexOf('data-section="propose"'));
    expect(section).toContain('>rejected<');
    expect(section).toContain('edge-9 was not serving');
    expect(section).toContain('withdrawn by Dana Ops at 10:45Z');
    expect(section).toContain('data-testid="withdrawn-count"');
    expect(section).toContain('1 withdrawn · content not shown');
    expect(html).not.toContain('finding 11');
  });

  it('renders the propose form with statement, claim class and confidence, and the roster header', () => {
    const html = render();
    expect(html).toContain('data-testid="propose-form"');
    expect(html).toContain('aria-label="Claim class"');
    expect(html).toContain('<option value="observation"');
    expect(html).toContain('<option value="directive"');
    expect(html).toContain('confidence 0–1');
    expect(html).toContain('Who has the current main context');
  });

  it('shows the loading and error states from the hook', () => {
    mockedUseGovernance.mockReturnValue(hook({ view: undefined, isLoading: true }));
    expect(render()).toContain('Loading the main context');
    mockedUseGovernance.mockReturnValue(hook({ view: undefined, isLoading: false, error: new Error('boom') }));
    const html = render();
    expect(html).toContain('Could not load the main context: boom');
    mockedUseGovernance.mockReturnValue(hook({ error: new Error('reason required') }));
    expect(render()).toContain('reason required');
  });

  it('passes canVote through so every vote control is disabled with the reason', () => {
    const html = render({ canVote: false });
    expect((html.match(/title="You are not permitted to vote in this room"/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it('never prints a raw human actor id', () => {
    expect(render()).not.toContain('h-dana');
  });
});
