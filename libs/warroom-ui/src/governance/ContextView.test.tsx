// ContextView.test.tsx — the Context tab (Main-Context Governance; operator
// direction 2026-09-03). `useGovernance` is mocked to a fixed view; the seen
// marker is injected so nothing touches localStorage.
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
import { ContextView } from './ContextView';
import { markerFor } from './seen';
import { NOW, view } from './fixtures';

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
    ...over,
  };
}

function render(props: Partial<React.ComponentProps<typeof ContextView>> = {}): string {
  const qc = new QueryClient();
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
});
