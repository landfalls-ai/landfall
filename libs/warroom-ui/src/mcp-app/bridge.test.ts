// The frame's message handling is pure functions precisely so this can be tested
// without a frame, a host or a DOM (feature 20260921-160000).
//
// The link tests are the ones that matter. Asking the host to open a URL is egress
// performed on the frame's behalf, and widget data is agent-derived from telemetry and
// repository integrations, so a URL inside it is attacker-influenceable.
import { landfallUrl, readPayload, isToolResultNotification, payloadOf, installBridge, CANVAS_META_KEY, type CanvasPayload } from './bridge';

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

  it('never calls a tool or asks for a display mode', () => {
    env.deliver(note, env.parent);
    const methods = env.posted.map((m) => (m as { method?: string }).method);
    expect(methods).not.toContain('tools/call');
    expect(methods).not.toContain('ui/request-display-mode');
  });

  it('stops listening after teardown', () => {
    teardown();
    expect(env.count()).toBe(0);
    env.deliver(note, env.parent);
    expect(rendered).toHaveLength(0);
  });
});
