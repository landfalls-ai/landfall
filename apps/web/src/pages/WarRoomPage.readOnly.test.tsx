// WarRoomPage.readOnly.test.tsx: a member whose role is `viewer` reads the whole room and writes
// nothing in it (landfalls-ai/landfall#2408). The server refuses every incident write for them, so
// the page hides what would fail. String-rendered, the way this app tests pages: the query cache is
// seeded with a small room, the role is a mock, and the modules that reach the network are stubbed.
//
// What it pins: the page passes `readOnly` to every part of the room that writes, and a responder
// still gets all of it. The parts have their own tests; this one is about the wiring, which is the
// part a new control can quietly skip.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

// `../api` reads `import.meta`, which Jest cannot compile.
jest.mock('../api', () => ({
  getMe: jest.fn(),
  getAccessToken: jest.fn(() => null),
  startDiagnosis: jest.fn(),
  pinWidget: jest.fn(),
  unpinWidget: jest.fn(),
}));
jest.mock('../analytics/useViewOnce', () => ({ useWarroomOpened: jest.fn() }));
jest.mock('../app/navigate', () => ({ navigate: jest.fn(), handleLinkClick: jest.fn() }));
jest.mock('../features/demo-wizard/DemoWizard', () => ({
  DemoWizard: () => jest.requireActual<typeof import('react')>('react').createElement('div', { 'data-testid': 'demo-wizard' }),
}));
jest.mock('../features/practice/PracticeGuideCard', () => ({
  PracticeGuideCard: () => null,
  isPracticeRoom: () => false,
}));

// The canvas, the Context tab and the three panels on the canvas are recorded rather than drawn, so the
// wiring (what the page hands each one) can be read directly. Each part is tested on its own elsewhere.
const mockProps: Record<string, Record<string, unknown>> = {};
jest.mock('@landfall/warroom-ui', () => {
  const actual = jest.requireActual<typeof import('@landfall/warroom-ui')>('@landfall/warroom-ui');
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const record =
    (name: string) =>
    (props: Record<string, unknown>) => {
      mockProps[name] = props;
      return createElement('div', { 'data-recorded': name }, props.extra as React.ReactNode);
    };
  return {
    ...actual,
    CanvasPanel: record('CanvasPanel'),
    ContextView: record('ContextView'),
    VettingPanel: record('VettingPanel'),
    BusinessImpactPanel: record('BusinessImpactPanel'),
    PagingActionsPanel: record('PagingActionsPanel'),
    OnCallPanel: record('OnCallPanel'),
  };
});

let mockReadOnly = false;
jest.mock('../app/useMyRole', () => ({
  useMyRole: () => ({
    role: mockReadOnly ? 'viewer' : 'responder',
    isAdmin: false,
    isLoading: false,
    ready: true,
    isViewer: mockReadOnly,
    isReadOnly: mockReadOnly,
  }),
}));

import { READ_ONLY_HINT, VIEWER_NOTICE, configureWarRoomUi } from '@landfall/warroom-ui';
import { href } from '../app/routes';
import { WarRoomPage } from './WarRoomPage';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

const EVENTS = [
  { seq: 0, type: 'incident.opened', actorType: 'system', payload: {} },
  { seq: 1, type: 'chat.message', actorType: 'human', actorId: 'u1', payload: { text: 'checkout is returning 5xx', displayName: 'Dana' } },
];

function render(view: 'canvas' | 'context' = 'canvas'): string {
  const client = new QueryClient();
  client.setQueryData(['incident-events', SLUG, INCIDENT], EVENTS);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <WarRoomPage slug={SLUG} incident={INCIDENT} view={view} />
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  // What `installWarRoomUiHost` answers, less the API client it reaches for (`import.meta`).
  configureWarRoomUi({
    apiBase: 'http://web.test',
    getAccessToken: () => null,
    href: {
      org: href.org,
      warroom: href.warroom,
      postmortem: href.postmortem,
      comms: href.comms,
      status: href.status,
      context: href.context,
      resources: (slug, key) => href.resources(slug, key),
      grandbo: href.grandbo,
    },
  });
  // The page reads its address once, in state initializers; the test host has a window with no location.
  const w = globalThis.window as unknown as Record<string, unknown>;
  w.location = { search: '', pathname: `/o/${SLUG}`, origin: 'http://localhost' };
  w.history = { state: null, replaceState: () => undefined };
});

beforeEach(() => {
  mockReadOnly = false;
  for (const k of Object.keys(mockProps)) delete mockProps[k];
});

describe('WarRoomPage for a viewer (landfalls-ai/landfall#2408)', () => {
  it('shows the conversation and no message box, with one line saying why', () => {
    mockReadOnly = true;
    const html = render();
    expect(html).toContain('checkout is returning 5xx');
    expect(html).not.toContain('wr-composer');
    expect(html).toContain('data-testid="viewer-notice"');
    expect(html.split(VIEWER_NOTICE)).toHaveLength(2);
  });

  it('offers no Start investigation in the header', () => {
    mockReadOnly = true;
    expect(render()).not.toContain('Start investigation');
  });

  it('keeps the header controls in view, disabled, with the reason', () => {
    mockReadOnly = true;
    const html = render();
    expect(html).toContain(READ_ONLY_HINT);
    // The Resolve button is in the row: disabled, and says why.
    const resolve = (html.match(/<button[^>]*>(?:(?!<\/button>).)*Resolve/g) ?? [])[0] ?? '';
    expect(resolve).toContain('disabled=""');
    expect(resolve).toContain(READ_ONLY_HINT);
  });

  it('mounts no guided-demo wizard', () => {
    mockReadOnly = true;
    expect(render()).not.toContain('data-testid="demo-wizard"');
  });

  it('a responder gets the message box, Start investigation and the wizard, so the lines above mean something', () => {
    const html = render();
    expect(html).toContain('wr-composer');
    expect(html).not.toContain('viewer-notice');
    expect(html).toContain('Start investigation');
    expect(html).toContain('data-testid="demo-wizard"');
    expect(html).not.toContain(READ_ONLY_HINT);
  });
});

describe('WarRoomPage hands the same answer to every part of the room that writes', () => {
  it('a viewer: the canvas is read only, nothing can be pinned, and the four panels on it are read only', () => {
    mockReadOnly = true;
    render();
    expect(mockProps.CanvasPanel.readOnly).toBe(true);
    expect(mockProps.CanvasPanel.onPin).toBeUndefined();
    expect(mockProps.CanvasPanel.onUnpin).toBeUndefined();
    expect(mockProps.VettingPanel.readOnly).toBe(true);
    expect(mockProps.BusinessImpactPanel.readOnly).toBe(true);
    expect(mockProps.PagingActionsPanel.readOnly).toBe(true);
    expect(mockProps.OnCallPanel.readOnly).toBe(true);
  });

  it('a viewer: the Context tab cannot vote or propose', () => {
    mockReadOnly = true;
    render('context');
    expect(mockProps.ContextView.canVote).toBe(false);
    expect(mockProps.ContextView.canPropose).toBe(false);
  });

  it('a responder: all of it is writable', () => {
    render();
    expect(mockProps.CanvasPanel.readOnly).toBe(false);
    expect(typeof mockProps.CanvasPanel.onPin).toBe('function');
    expect(typeof mockProps.CanvasPanel.onUnpin).toBe('function');
    expect(mockProps.VettingPanel.readOnly).toBe(false);
    expect(mockProps.BusinessImpactPanel.readOnly).toBe(false);
    expect(mockProps.PagingActionsPanel.readOnly).toBe(false);
    expect(mockProps.OnCallPanel.readOnly).toBe(false);
    render('context');
    expect(mockProps.ContextView.canVote).toBe(true);
    expect(mockProps.ContextView.canPropose).toBe(true);
  });
});
