// CliAuthHandoff.test.tsx — the CLI sign-in handoff must ASK before it hands
// the browser's session to the CLI (the silent-approval bug, 2026-09-28).
//
// The property under test is a negative one: mounting the page must not call
// `cliHandoff`. It used to, for whichever account happened to be signed in to
// the browser that opened the link.
//
// No jsdom or test renderer is installed in this repo, so this mounts through
// `react-dom/client` onto a minimal host node, the approach
// `libs/org-ui/src/admin/AdminAdmitConfig.test.tsx` documents: just the DOM
// operations React's commit phase performs, and clicks delivered by calling
// the button's React `onClick` prop. The API module is mocked wholesale (the
// real client uses `import.meta`).

jest.mock('../../api', () => ({
  cliHandoff: jest.fn(),
  getAccessToken: jest.fn(),
  clearAccessToken: jest.fn(),
  clearSession: jest.fn(),
  getMe: jest.fn(),
  getRefreshToken: jest.fn(),
  revokeSession: jest.fn(),
}));

jest.mock('../org/apiErrors', () => ({
  isSessionExpired: (err: unknown) =>
    err instanceof Error && err.message === 'authentication_failed',
}));

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  cliHandoff,
  clearAccessToken,
  clearSession,
  getAccessToken,
  getMe,
  getRefreshToken,
  revokeSession,
} from '../../api';
import { CliAuthHandoff } from './CliAuthHandoff';

const handoffMock = cliHandoff as jest.MockedFunction<typeof cliHandoff>;
const tokenMock = getAccessToken as jest.MockedFunction<typeof getAccessToken>;
const meMock = getMe as jest.MockedFunction<typeof getMe>;
const clearTokenMock = clearAccessToken as jest.MockedFunction<typeof clearAccessToken>;

// ---- a minimal host tree for react-dom/client ------------------------------

class HostNode {
  readonly childNodes: HostNode[] = [];
  parentNode: HostNode | null = null;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  nodeValue = '';
  namespaceURI: string | null = null;

  constructor(
    readonly nodeType: 1 | 3 | 9,
    readonly tagName: string,
    readonly ownerDocument: HostNode | null,
    text = '',
  ) {
    this.nodeValue = text;
  }

  get nodeName(): string {
    return this.tagName;
  }
  get firstChild(): HostNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): HostNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): HostNode | null {
    const p = this.parentNode;
    if (!p) return null;
    return p.childNodes[p.childNodes.indexOf(this) + 1] ?? null;
  }
  get textContent(): string {
    return this.nodeType === 3
      ? this.nodeValue
      : this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(text: string) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes.length = 0;
    if (text) this.appendChild(this.ownerDocument!.createTextNode(text));
  }

  createElement(tag: string): HostNode {
    return new HostNode(1, tag.toUpperCase(), this);
  }
  createElementNS(_ns: string, tag: string): HostNode {
    return this.createElement(tag);
  }
  createTextNode(text: string): HostNode {
    return new HostNode(3, '#text', this, text);
  }

  appendChild(child: HostNode): HostNode {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child: HostNode, before: HostNode | null): HostNode {
    if (!before) return this.appendChild(child);
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.childNodes.splice(this.childNodes.indexOf(before), 0, child);
    return child;
  }
  removeChild(child: HostNode): HostNode {
    const i = this.childNodes.indexOf(child);
    if (i >= 0) this.childNodes.splice(i, 1);
    child.parentNode = null;
    return child;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  addEventListener(): void {
    /* inert: clicks are delivered through React's own props */
  }
  removeEventListener(): void {
    /* inert */
  }

  find(pred: (n: HostNode) => boolean): HostNode | null {
    for (const c of this.childNodes) {
      if (pred(c)) return c;
      const hit = c.find(pred);
      if (hit) return hit;
    }
    return null;
  }

  reactProps(): Record<string, unknown> {
    const key = Object.keys(this).find((k) => k.startsWith('__reactProps$'));
    return key ? ((this as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
  }
}

function byTestId(container: HostNode, id: string): HostNode | null {
  return container.find((n) => n.nodeType === 1 && n.getAttribute('data-testid') === id);
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

/** The button's React `onClick`, captured so a test can call it again after
 * React has removed the node (a stale handler, as a double click would be). */
function handlerOf(node: HostNode | null): () => void {
  if (!node) throw new Error('no such button rendered');
  const onClick = node.reactProps()['onClick'];
  if (typeof onClick !== 'function') throw new Error('the button has no onClick');
  return onClick as () => void;
}

async function press(handler: () => void): Promise<void> {
  await act(async () => {
    handler();
  });
  await settle();
}

async function click(node: HostNode | null): Promise<void> {
  await press(handlerOf(node));
}

// ---- window.location + fetch ------------------------------------------------

type TestWindow = {
  location: { pathname: string; search: string; href: string };
  HTMLIFrameElement?: unknown;
};
const win = (globalThis as unknown as { window: TestWindow }).window;
const fetchMock = jest.fn();

function setLocation(search: string): void {
  win.location = { pathname: '/cli-auth', search, href: `/cli-auth${search}` };
}

const ME = {
  email: 'dana@acme.test',
  displayName: 'Dana',
  sessionOrganization: { slug: 'acme', name: 'Acme Corp' },
};

let mounted: { container: HostNode; root: Root } | null = null;

async function mount(): Promise<HostNode> {
  const document = new HostNode(9, '#document', null);
  const container = document.createElement('div');
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(<CliAuthHandoff />);
  });
  await settle();
  mounted = { container, root };
  return container;
}

beforeAll(() => {
  const g = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean; fetch: unknown };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.fetch = fetchMock;
  win.HTMLIFrameElement ??= class HTMLIFrameElement {};
});

beforeEach(() => {
  jest.clearAllMocks();
  tokenMock.mockReturnValue('access-token');
  meMock.mockResolvedValue(ME);
  handoffMock.mockResolvedValue({ accessToken: 'cli-a', refreshToken: 'cli-r' } as never);
  fetchMock.mockResolvedValue({ ok: true, status: 200 });
  setLocation('?nonce=n-123&port=45678&org=acme');
});

afterEach(async () => {
  if (mounted) {
    const { root } = mounted;
    await act(async () => {
      root.unmount();
    });
    mounted = null;
  }
});

describe('CliAuthHandoff: confirm before connecting', () => {
  it('does NOT call cliHandoff on mount', async () => {
    await mount();
    expect(meMock).toHaveBeenCalledTimes(1);
    expect(handoffMock).not.toHaveBeenCalled();
  });

  it('names the account and organization being connected', async () => {
    const container = await mount();
    const text = container.textContent;
    expect(text).toContain('Connect the command line?');
    expect(text).toContain(
      'This signs the landfall CLI on this computer in as dana@acme.test in Acme Corp.',
    );
    expect(byTestId(container, 'cli-auth-connect')?.textContent).toBe('Connect as dana@acme.test');
    expect(byTestId(container, 'cli-auth-org-mismatch')).toBeNull();
  });

  it('warns when the link names a different organization than the session', async () => {
    setLocation('?nonce=n-123&port=45678&org=globex');
    const container = await mount();
    const warning = byTestId(container, 'cli-auth-org-mismatch');
    expect(warning).not.toBeNull();
    expect(warning?.textContent).toContain('globex');
    expect(warning?.textContent).toContain('Acme Corp');
  });

  it('Connect calls cliHandoff exactly once with the nonce, then shows the done state', async () => {
    const container = await mount();
    const connect = handlerOf(byTestId(container, 'cli-auth-connect'));
    await press(connect);
    expect(handoffMock).toHaveBeenCalledTimes(1);
    // A CLI link names no client; the fourth argument is the Edge label and stays unset.
    expect(handoffMock).toHaveBeenCalledWith(45678, 'acme', 'n-123', undefined);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:45678/callback',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(container.textContent).toContain('Command line connected');

    // A second press on the (now stale) handler does not hand off again.
    await press(connect);
    expect(handoffMock).toHaveBeenCalledTimes(1);
  });

  it('Cancel never calls cliHandoff', async () => {
    const container = await mount();
    const connect = handlerOf(byTestId(container, 'cli-auth-connect'));
    await click(byTestId(container, 'cli-auth-cancel'));
    expect(container.textContent).toContain(
      'Cancelled. Nothing was connected. You can close this tab.',
    );
    expect(byTestId(container, 'cli-auth-connect')).toBeNull();
    // Even a stale Connect handler cannot hand off after a cancel.
    await press(connect);
    expect(handoffMock).not.toHaveBeenCalled();
  });

  it('"Switch account" signs this browser out and returns via sign-in, never handing off', async () => {
    (getRefreshToken as jest.Mock).mockReturnValue('refresh-token');
    const container = await mount();
    await click(byTestId(container, 'cli-auth-switch'));
    expect(revokeSession).toHaveBeenCalledWith('refresh-token');
    expect(clearSession).toHaveBeenCalled();
    expect(win.location.href).toContain(
      `returnTo=${encodeURIComponent('/cli-auth?nonce=n-123&port=45678&org=acme')}`,
    );
    expect(handoffMock).not.toHaveBeenCalled();
  });

  it('a dead session on /me clears the token and redirects to sign-in, never handing off', async () => {
    meMock.mockRejectedValue(new Error('authentication_failed'));
    await mount();
    expect(clearTokenMock).toHaveBeenCalled();
    expect(win.location.href).toContain('returnTo=');
    expect(handoffMock).not.toHaveBeenCalled();
  });

  it('shows the title alone while it looks the account up, with no filler line under it', async () => {
    meMock.mockReturnValue(new Promise(() => undefined) as never);
    const container = await mount();
    expect(container.textContent).toContain('Checking your account…');
    expect(container.textContent).not.toContain('Looking up which account');
    expect(container.textContent).not.toContain('Handing your session');
  });

  it('keeps Switch account and Cancel as links under the one Connect button', async () => {
    const container = await mount();
    expect(byTestId(container, 'cli-auth-switch')?.textContent).toBe('Switch account');
    expect(byTestId(container, 'cli-auth-cancel')?.textContent).toBe('Cancel');
    expect(byTestId(container, 'cli-auth-switch')?.getAttribute('class')).toBe('link');
    expect(byTestId(container, 'cli-auth-cancel')?.getAttribute('class')).toBe('link');
  });

  it('a malformed link is refused without reading /me', async () => {
    setLocation('?port=45678');
    const container = await mount();
    expect(container.textContent).toContain('This link is malformed.');
    expect(meMock).not.toHaveBeenCalled();
    expect(handoffMock).not.toHaveBeenCalled();
  });
});

// specs/20261018-ui-overhaul (live Edge run): Landfall Edge signs in through the same
// page and used to be told to connect "the command line" and return to "your
// terminal". `client=edge` on the link names it; the CLI's own words do not change.
describe('CliAuthHandoff: which app is being connected', () => {
  beforeEach(() => {
    // Edge sends the nonce and the client, and no loopback port.
    setLocation('?nonce=n-edge&client=edge');
  });

  it('names Landfall Edge on the confirm card and says nothing of the command line', async () => {
    const container = await mount();
    const text = container.textContent;
    expect(text).toContain('Connect Landfall Edge?');
    expect(text).toContain('This signs Landfall Edge on this computer in as dana@acme.test in Acme Corp.');
    expect(text).not.toContain('command line');
    expect(text).not.toContain('CLI');
    expect(text).not.toContain('terminal');
  });

  it('hands off once with the Edge label, no port, then says to return to Landfall Edge', async () => {
    const container = await mount();
    await click(byTestId(container, 'cli-auth-connect'));
    expect(handoffMock).toHaveBeenCalledTimes(1);
    expect(handoffMock).toHaveBeenCalledWith(undefined, undefined, 'n-edge', 'edge');
    // No port, so no push to a loopback listener: the app polls for the grant.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Landfall Edge connected');
    expect(container.textContent).toContain('You can close this tab and return to Landfall Edge.');
    expect(container.textContent).not.toContain('terminal');
  });

  it('says Connecting Landfall Edge while it works', async () => {
    handoffMock.mockReturnValue(new Promise(() => undefined) as never);
    const container = await mount();
    await click(byTestId(container, 'cli-auth-connect'));
    expect(container.textContent).toContain('Connecting Landfall Edge…');
    expect(container.textContent).not.toContain('command line');
  });

  it('keeps the label through a sign-in on the way: the return link still says edge', async () => {
    (getRefreshToken as jest.Mock).mockReturnValue('refresh-token');
    const container = await mount();
    await click(byTestId(container, 'cli-auth-switch'));
    expect(win.location.href).toContain(`returnTo=${encodeURIComponent('/cli-auth?nonce=n-edge&client=edge')}`);
  });

  it('tells a malformed Edge link to start again from Landfall Edge, not to run landfall login', async () => {
    setLocation('?client=edge');
    const container = await mount();
    expect(container.textContent).toContain('This link is malformed. Start the sign-in again from Landfall Edge.');
    expect(container.textContent).not.toContain('landfall login');
    expect(handoffMock).not.toHaveBeenCalled();
  });

  it('treats any other client value as the CLI, with the CLI words and no label sent', async () => {
    setLocation('?nonce=n-123&port=45678&org=acme&client=desktop');
    const container = await mount();
    expect(container.textContent).toContain('Connect the command line?');
    await click(byTestId(container, 'cli-auth-connect'));
    expect(handoffMock).toHaveBeenCalledWith(45678, 'acme', 'n-123', undefined);
    expect(container.textContent).toContain('You can close this tab and return to your terminal.');
  });
});
