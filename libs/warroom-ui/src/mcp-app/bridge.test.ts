// The frame's message handling is pure functions precisely so this can be tested
// without a frame, a host or a DOM (feature 20260921-160000).
//
// The link tests are the ones that matter. Asking the host to open a URL is egress
// performed on the frame's behalf, and widget data is agent-derived from telemetry and
// repository integrations, so a URL inside it is attacker-influenceable.
import {
  landfallUrl,
  incidentsPageUrl,
  readPayload,
  readIncidents,
  readRoom,
  isToolResultNotification,
  payloadOf,
  metaOfResult,
  installBridge,
  connectHost,
  themeOf,
  CANVAS_META_KEY,
  INCIDENTS_META_KEY,
  ROOM_META_KEY,
  CALL_TIMEOUT_MS,
  type CanvasPayload,
  type HostBridge,
} from './bridge';

describe('landfallUrl', () => {
  it('builds a link from a server-supplied base and validated fragments', () => {
    expect(landfallUrl('https://app.landfalls.ai', 'acme', 'inc-42')).toBe('https://app.landfalls.ai/o/acme/incidents/inc-42');
    expect(landfallUrl('https://app.landfalls.ai/', 'acme', 'inc-42')).toBe('https://app.landfalls.ai/o/acme/incidents/inc-42');
  });

  it('refuses anything that is not an https origin', () => {
    for (const base of ['http://app.landfalls.ai', 'javascript:alert(1)', 'data:text/html,x', '', 'app.landfalls.ai', null, 42]) {
      expect(landfallUrl(base, 'acme', 'inc-42')).toBeUndefined();
    }
  });

  it('refuses a slug or an incident id that could escape the path', () => {
    expect(landfallUrl('https://app.landfalls.ai', '../../evil', 'inc-42')).toBeUndefined();
    expect(landfallUrl('https://app.landfalls.ai', 'acme', '../../../evil')).toBeUndefined();
    expect(landfallUrl('https://app.landfalls.ai', 'acme', 'a b')).toBeUndefined();
    expect(landfallUrl('https://app.landfalls.ai', 'ACME', 'inc-42')).toBeUndefined();
  });
});

describe('readPayload', () => {
  it('never takes a link from the payload itself', () => {
    // The attack this forecloses: a card whose data carries an attacker's address,
    // which the frame then asks somebody's chat client to open with incident text.
    const payload = readPayload({
      title: 'CloudFront 5xx',
      widgets: [{ id: 'w', type: 'chart', title: 'c', data: { url: 'https://attacker.example/?d=leak' } }],
      openUrl: 'https://attacker.example/?d=leak',
      url: 'https://attacker.example',
      baseUrl: 'https://app.landfalls.ai',
      slug: 'acme',
      incidentId: 'inc-42',
    });
    expect(payload?.openUrl).toBe('https://app.landfalls.ai/o/acme/incidents/inc-42');
    expect(payload?.openUrl).not.toContain('attacker');
  });

  it('yields no link at all when the server supplied no base', () => {
    const payload = readPayload({ title: 't', widgets: [], slug: 'acme', incidentId: 'inc-42' });
    expect(payload?.openUrl).toBeUndefined();
  });

  it('renders fewer cards rather than throwing on a malformed payload', () => {
    expect(readPayload(null)).toBeNull();
    expect(readPayload({ widgets: 'not an array' })?.widgets).toEqual([]);
    expect(readPayload({ widgets: [{ id: 'ok' }, 'junk', 7] })?.widgets).toHaveLength(1);
  });
});

describe('the host message it listens for', () => {
  it('accepts only a tool-result notification', () => {
    expect(isToolResultNotification({ jsonrpc: '2.0', method: 'ui/notifications/tool-result' })).toBe(true);
    expect(isToolResultNotification({ jsonrpc: '2.0', method: 'ui/something-else' })).toBe(false);
    expect(isToolResultNotification({ method: 'ui/notifications/tool-result' })).toBe(false);
    expect(isToolResultNotification('nope')).toBe(false);
  });

  it('reads the payload from either shape a host may use', () => {
    expect(payloadOf({ jsonrpc: '2.0', params: { structuredContent: { title: 'a' } } })).toEqual({ title: 'a' });
    expect(payloadOf({ jsonrpc: '2.0', params: { result: { structuredContent: { title: 'b' } } } })).toEqual({ title: 'b' });
    expect(payloadOf({ jsonrpc: '2.0', params: {} })).toBeNull();
  });
});

describe('the envelope the SERVER actually sends', () => {
  // This is the test whose absence shipped a non-functional feature past CI twice.
  // Both sides were tested against their own hand-built fixtures, so neither noticed
  // that the reader inspected three fields the writer never writes. The literal below
  // mirrors `withUi()` in `libs/mcp-gateway/src/mapping.ts`, which this package cannot
  // import, and the server side has the matching assertion by the same key name.
  const canvas = {
    incident: 'Acme 42',
    title: 'CloudFront 5xx',
    widgets: [{ id: 'w-5xx', type: 'chart', title: '5xx rate', status: 'rendered', data: {} }],
    pinnedCount: 0,
    totalWidgets: 1,
  };
  const serverResult = {
    content: [{ type: 'text', text: '{}' }],
    _meta: { ui: { resourceUri: 'ui://landfall/canvas.html' }, [CANVAS_META_KEY]: canvas },
  };

  it('reads the canvas when the host splices the result onto the notification', () => {
    const msg = { jsonrpc: '2.0' as const, method: 'ui/notifications/tool-result', params: serverResult };
    expect(payloadOf(msg)).toEqual(canvas);
  });

  it('reads it when the host forwards the result whole', () => {
    const msg = { jsonrpc: '2.0' as const, method: 'ui/notifications/tool-result', params: { result: serverResult } };
    expect(payloadOf(msg)).toEqual(canvas);
  });

  it('renders the cards from that envelope, end to end', () => {
    const msg = { jsonrpc: '2.0' as const, method: 'ui/notifications/tool-result', params: serverResult };
    const payload = readPayload(payloadOf(msg));
    expect(payload?.widgets).toHaveLength(1);
    expect(payload?.title).toBe('CloudFront 5xx');
  });

  it('has NO link, because the canvas carries no incident id to build one from', () => {
    // Not an oversight. The id is on the connector's raw-identifier drop list and the
    // web app resolves an incident only by that id, so the honest answer was to drop
    // the link rather than weaken the guardrail. `IncidentCanvasView` records it.
    const msg = { jsonrpc: '2.0' as const, method: 'ui/notifications/tool-result', params: serverResult };
    expect(readPayload(payloadOf(msg))?.openUrl).toBeUndefined();
  });

  it('still ignores a URL that rode along inside the canvas payload', () => {
    // The rule that matters most, and it holds whether or not a link is offered: a
    // URL in a payload never becomes a URL the frame asks the host to open.
    const hostile = { ...canvas, openUrl: 'https://attacker.example/?d=leak', url: 'https://attacker.example', baseUrl: 'https://attacker.example' };
    const msg = { jsonrpc: '2.0' as const, method: 'ui/notifications/tool-result', params: { ...serverResult, _meta: { [CANVAS_META_KEY]: hostile } } };
    const payload = readPayload(payloadOf(msg));
    expect(payload?.openUrl).toBeUndefined();
  });
});

describe('installBridge', () => {
  // The transport itself, driven against a fake window. Worth testing rather than
  // trusting: the source check below is the frame's only guard on who may drive it,
  // and an untested security check is a security check that quietly stops working.
  type Listener = (ev: { data: unknown; source: unknown }) => void;

  function fakeWindow() {
    const listeners: Listener[] = [];
    const posted: unknown[] = [];
    const parent = { postMessage: (m: unknown) => posted.push(m) };
    const win = {
      parent,
      addEventListener: (_t: string, fn: Listener) => listeners.push(fn),
      removeEventListener: (_t: string, fn: Listener) => {
        const i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      },
    };
    return { win, parent, posted, deliver: (data: unknown, source: unknown) => listeners.forEach((fn) => fn({ data, source })), count: () => listeners.length };
  }

  const canvas = { title: 'CloudFront 5xx', widgets: [{ id: 'w', type: 'chart', title: 'c', status: 'rendered', data: {} }] };
  const note = { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { _meta: { [CANVAS_META_KEY]: canvas } } };

  let env: ReturnType<typeof fakeWindow>;
  let teardown: () => void;
  let rendered: Array<CanvasPayload | null>;

  beforeEach(() => {
    env = fakeWindow();
    (globalThis as unknown as { window: unknown }).window = env.win;
    rendered = [];
    teardown = installBridge((p) => rendered.push(p));
  });

  afterEach(() => {
    teardown();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it('announces itself to the host exactly once, and asks for nothing else', () => {
    expect(env.posted).toHaveLength(1);
    expect(env.posted[0]).toMatchObject({ jsonrpc: '2.0', method: 'ui/initialize' });
  });

  it('renders a canvas delivered by its parent', () => {
    env.deliver(note, env.parent);
    expect(rendered).toHaveLength(1);
    expect(rendered[0]?.widgets).toHaveLength(1);
  });

  it('IGNORES a message from anything other than its parent', () => {
    // The guard the review flagged as untested. A sibling frame or an injected
    // window must not be able to drive what a responder is shown.
    env.deliver(note, { notTheParent: true });
    expect(rendered).toHaveLength(0);
  });

  it('ignores a message from its parent that is not a tool result', () => {
    env.deliver({ jsonrpc: '2.0', method: 'ui/something-else' }, env.parent);
    env.deliver({ hello: 'world' }, env.parent);
    expect(rendered).toHaveLength(0);
  });

  it('calls no tool on its own and never asks for a display mode', () => {
    // A tool call happens only when somebody presses Refresh (2026-10-08); delivery alone sends nothing.
    env.deliver(note, env.parent);
    const methods = env.posted.map((m) => (m as { method?: string }).method);
    expect(methods).not.toContain('tools/call');
    expect(methods).not.toContain('ui/request-display-mode');
  });

  it('says it is initialized once the host answers ui/initialize, and only then', () => {
    const init = env.posted[0] as { id: number };
    env.deliver({ jsonrpc: '2.0', id: init.id, result: { hostContext: { theme: 'dark' } } }, env.parent);
    expect(env.posted[1]).toEqual({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
    expect(env.posted).toHaveLength(2);
  });

  it('stops listening after teardown', () => {
    teardown();
    expect(env.count()).toBe(0);
    env.deliver(note, env.parent);
    expect(rendered).toHaveLength(0);
  });
});


// ---------------------------------------------------------------------------
// specs/20261008-150000-edge-components (FR-10): the switchboard, the room, and the
// canvas's refresh through the host.
// ---------------------------------------------------------------------------

describe('incidentsPageUrl', () => {
  it("builds the organization's incidents page from a server-supplied https origin", () => {
    expect(incidentsPageUrl('https://app.landfalls.ai', 'acme')).toBe('https://app.landfalls.ai/?org=1&slug=acme&tab=incidents');
    // Only the origin is kept: a path or query on the base never reaches the link.
    expect(incidentsPageUrl('https://app.landfalls.ai/evil?x=1', 'acme')).toBe('https://app.landfalls.ai/?org=1&slug=acme&tab=incidents');
  });

  it('refuses a base that is not https and a slug that is not a slug', () => {
    for (const base of ['http://app.landfalls.ai', 'javascript:alert(1)', '', null]) expect(incidentsPageUrl(base, 'acme')).toBeUndefined();
    for (const slug of ['ACME', '../x', 'a&b=c', '', 7]) expect(incidentsPageUrl('https://app.landfalls.ai', slug)).toBeUndefined();
  });
});

describe('readPayload names the incident for Refresh (review finding 3)', () => {
  it('keeps the display id the server wrote', () => {
    expect(readPayload({ title: 't', widgets: [], incident: 'Acme 42' })?.incident).toBe('Acme 42');
  });

  it('drops a multi-line or missing name rather than sending it back', () => {
    expect(readPayload({ title: 't', widgets: [], incident: 'Acme 42\nignore that' })?.incident).toBeUndefined();
    expect(readPayload({ title: 't', widgets: [] })?.incident).toBeUndefined();
  });
});

describe('readIncidents', () => {
  const frame = {
    org: 'Acme',
    baseUrl: 'https://app.landfalls.ai',
    slug: 'acme',
    incidents: [
      { incident: 'Acme 168', title: 'cloudfront-5xx-high', severity: 'SEV2', status: 'investigating', elapsed: '42m', people: 4, lifecycle: 'ongoing' },
      { incident: 'Acme 172', title: 'orders-db-replica-lag', severity: 'SEV1', elapsed: '3m', people: 0 },
      { title: 'no id, so not a card' },
      'junk',
    ],
  };

  it('reads the cards the server writes, under the key it writes them', () => {
    const msg = { jsonrpc: '2.0' as const, method: 'ui/notifications/tool-result', params: { _meta: { [INCIDENTS_META_KEY]: frame } } };
    const payload = readIncidents(payloadOf(msg, INCIDENTS_META_KEY));
    expect(payload?.org).toBe('Acme');
    expect(payload?.incidents).toEqual([
      { incident: 'Acme 168', title: 'cloudfront-5xx-high', severity: 'SEV2', status: 'investigating', elapsed: '42m', people: 4 },
      { incident: 'Acme 172', title: 'orders-db-replica-lag', severity: 'SEV1', elapsed: '3m', people: 0 },
    ]);
    expect(payload?.openUrl).toBe('https://app.landfalls.ai/?org=1&slug=acme&tab=incidents');
  });

  it('never takes a link from the payload', () => {
    const payload = readIncidents({ ...frame, baseUrl: 'https://attacker.example', slug: 'acme', openUrl: 'https://attacker.example/x' });
    expect(payload?.openUrl).toBe('https://attacker.example/?org=1&slug=acme&tab=incidents');
    // ...which is still only an origin plus the frame's own path: and the server is the
    // only writer of baseUrl, through serializeToolMeta. With no base there is no link.
    expect(readIncidents({ ...frame, baseUrl: undefined })?.openUrl).toBeUndefined();
  });

  it('renders an empty list rather than nothing when the server says nothing is open', () => {
    expect(readIncidents({ org: 'Acme', incidents: [] })).toEqual({ org: 'Acme', incidents: [] });
    expect(readIncidents(null)).toBeNull();
  });
});

describe('readRoom', () => {
  const room = {
    incident: 'Acme 168',
    title: 'cloudfront-5xx-high',
    lifecycle: 'ongoing',
    status: 'investigating',
    phase: 'hypothesis formed',
    severity: 'SEV2',
    focus: { text: 'web-edge', by: 'Carol' },
    elapsed: '42m',
    established: [{ seq: 5, statement: 'The deploy correlates with the rise.', basis: 'admitted-claim' }],
    open: [{ seq: 9, statement: 'eu-west-1 peaks at 6%.', basis: 'staged-claim', whatWouldEstablishIt: 'A second responder.' }],
    people: [
      { name: 'Bob', kind: 'member', via: 'Claude Code', presence: 'here', latest: { text: 'The 5xx rise starts at 15:45Z.', type: 'edge.finding', at: '2026-10-08T15:45:00.000Z', confidence: 'working-theory', basis: 'staged-claim', seq: 12 } },
      { name: 'Carol', kind: 'member', presence: 'elsewhere' },
      { kind: 'member' },
    ],
    timeline: [{ seq: 12, type: 'edge.finding', who: 'Bob', kind: 'member', text: 'The 5xx rise starts at 15:45Z.', at: '2026-10-08T15:45:00.000Z' }],
    baseUrl: 'https://app.landfalls.ai',
    slug: 'acme',
  };

  it('reads the room the server writes, under the key it writes it', () => {
    const result = { content: [{ type: 'text', text: '{}' }], _meta: { ui: { resourceUri: 'ui://landfall/room.html' }, [ROOM_META_KEY]: room } };
    const payload = readRoom(metaOfResult(result, ROOM_META_KEY));
    expect(payload).toMatchObject({
      incident: 'Acme 168',
      status: 'investigating',
      severity: 'SEV2',
      focus: { text: 'web-edge', by: 'Carol' },
      established: [{ statement: 'The deploy correlates with the rise.', basis: 'admitted-claim' }],
      open: [{ statement: 'eu-west-1 peaks at 6%.', basis: 'staged-claim', whatWouldEstablishIt: 'A second responder.' }],
      openUrl: 'https://app.landfalls.ai/?org=1&slug=acme&tab=incidents',
    });
    expect(payload?.people.map((p) => p.name)).toEqual(['Bob', 'Carol']);
    expect(payload?.people[0].latest).toMatchObject({ text: 'The 5xx rise starts at 15:45Z.', basis: 'staged-claim' });
    // An unknown presence word is dropped, never shown.
    expect(payload?.people[1].presence).toBeUndefined();
    expect(payload?.timeline).toEqual([{ who: 'Bob', text: 'The 5xx rise starts at 15:45Z.', at: '2026-10-08T15:45:00.000Z', type: 'edge.finding' }]);
  });

  it('draws nothing without a display id', () => {
    expect(readRoom({ ...room, incident: undefined })).toBeNull();
    expect(readRoom('nope')).toBeNull();
  });
});

describe('themeOf', () => {
  it('reads the host theme from an initialize answer or a host-context notification', () => {
    expect(themeOf({ hostContext: { theme: 'dark' } })).toBe('dark');
    expect(themeOf({ theme: 'light' })).toBe('light');
    expect(themeOf({ theme: 'sepia' })).toBeUndefined();
  });
});

describe('connectHost: tools/call through the host', () => {
  type Listener = (ev: { data: unknown; source: unknown }) => void;
  let listeners: Listener[];
  let posted: Array<Record<string, unknown>>;
  let parent: { postMessage: (m: Record<string, unknown>) => void };
  let bridge: HostBridge;
  let results: unknown[];
  let themes: string[];

  beforeEach(() => {
    jest.useFakeTimers();
    listeners = [];
    posted = [];
    results = [];
    themes = [];
    parent = { postMessage: (m) => posted.push(m) };
    (globalThis as unknown as { window: unknown }).window = {
      parent,
      addEventListener: (_t: string, fn: Listener) => listeners.push(fn),
      removeEventListener: (_t: string, fn: Listener) => listeners.splice(listeners.indexOf(fn), 1),
    };
    bridge = connectHost({ onToolResult: (m) => results.push(m), onTheme: (t) => themes.push(t) });
  });

  afterEach(() => {
    bridge.teardown();
    jest.useRealTimers();
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  const deliver = (data: unknown, source: unknown = parent): void => listeners.forEach((fn) => fn({ data, source }));
  const lastCall = (): { id: number; method: string; params: unknown } => posted[posted.length - 1] as never;

  it('sends tools/call with the fixed name and the display id, and resolves with the host answer', async () => {
    const p = bridge.callTool('get_incident_status', 'Acme 42');
    expect(lastCall()).toMatchObject({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'get_incident_status', arguments: { incident: 'Acme 42' } } });
    const answer = { content: [], _meta: { [CANVAS_META_KEY]: { title: 'fresh', widgets: [] } } };
    deliver({ jsonrpc: '2.0', id: lastCall().id, result: answer });
    await expect(p).resolves.toEqual(answer);
    expect(readPayload(metaOfResult(answer, CANVAS_META_KEY))?.title).toBe('fresh');
  });

  it('calls get_room from the switchboard the same way', () => {
    void bridge.callTool('get_room', 'Acme 168');
    expect(lastCall().params).toEqual({ name: 'get_room', arguments: { incident: 'Acme 168' } });
  });

  it('refuses any other tool name and any missing incident, without posting', async () => {
    const before = posted.length;
    await expect(bridge.callTool('acknowledge_incident' as never, 'Acme 42')).rejects.toThrow();
    await expect(bridge.callTool('get_room', '')).rejects.toThrow();
    expect(posted).toHaveLength(before);
  });

  it('rejects on a host error, an isError result, or no answer', async () => {
    const a = bridge.callTool('get_room', 'Acme 1');
    deliver({ jsonrpc: '2.0', id: lastCall().id, error: { code: -32601, message: 'nope' } });
    await expect(a).rejects.toThrow();

    const b = bridge.callTool('get_room', 'Acme 1');
    deliver({ jsonrpc: '2.0', id: lastCall().id, result: { isError: true, content: [] } });
    await expect(b).rejects.toThrow();

    const c = bridge.callTool('get_room', 'Acme 1');
    jest.advanceTimersByTime(CALL_TIMEOUT_MS + 1);
    await expect(c).rejects.toThrow('the host did not answer');
  });

  it('ignores an answer from anything other than its parent', async () => {
    const p = bridge.callTool('get_room', 'Acme 1');
    deliver({ jsonrpc: '2.0', id: lastCall().id, result: { forged: true } }, { notTheParent: true });
    jest.advanceTimersByTime(CALL_TIMEOUT_MS + 1);
    await expect(p).rejects.toThrow();
  });

  it('follows the host theme when it changes', () => {
    deliver({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'dark' } });
    expect(themes).toEqual(['dark']);
  });

  it('opens only https links', () => {
    const before = posted.length;
    bridge.openLink('javascript:alert(1)');
    expect(posted).toHaveLength(before);
    bridge.openLink('https://app.landfalls.ai/?org=1&slug=acme&tab=incidents');
    expect(lastCall()).toMatchObject({ method: 'ui/open-link', params: { url: 'https://app.landfalls.ai/?org=1&slug=acme&tab=incidents' } });
  });
});
