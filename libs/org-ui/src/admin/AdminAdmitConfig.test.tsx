// AdminAdmitConfig.test.tsx — feature 20260904-095747 T025 (D2 / FR-009).
//
// Jest + `renderToStaticMarkup`, no jsdom, `../api` mocked wholesale — the
// convention `RetractionDeliveryConfig.test.tsx` and `AgentInstructionsSettings.test.tsx`
// state. The first render is asserted as a string; the label the spec names
// is asserted directly so the setting is findable by the words the docs and
// the 409 message use.
//
// The toggle INTERACTION (PR #2174 review) needs a mounted tree, and this repo
// installs neither jsdom nor a test renderer. So the interaction cases mount
// through `react-dom/client` onto a minimal host node defined below: just the
// handful of DOM operations React's commit phase performs on it (create,
// append, insert, remove, set/remove attribute, text content, an inert event
// listener) — enough to hold the tree and read it back. The click is delivered
// by calling the button's React `onClick` prop (React keeps a node's current
// props on the node itself), not through an event system this host does not
// have. What is asserted is the component's behaviour: the PATCH it sends, the
// optimistic state, the revert and the error message.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  getGovernanceSettings: jest.fn(() => new Promise(() => undefined)),
  setGovernanceSettings: jest.fn(),
}));

import { getGovernanceSettings, setGovernanceSettings } from '../api';
import { ADMIN_ADMIT_LABEL, AdminAdmitConfig } from './AdminAdmitConfig';

const getMock = getGovernanceSettings as jest.MockedFunction<typeof getGovernanceSettings>;
const setMock = setGovernanceSettings as jest.MockedFunction<typeof setGovernanceSettings>;

const SETTINGS = { retractionDeliveryMode: 'urgency-routing' as const, retractionDeliveryModes: ['urgency-routing' as const], adminAdmitEnabled: true };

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
    return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((c) => c.textContent).join('');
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
    /* inert: clicks are delivered through React's own props, see below */
  }
  removeEventListener(): void {
    /* inert */
  }

  /** Depth-first search of the subtree. */
  find(pred: (n: HostNode) => boolean): HostNode | null {
    for (const c of this.childNodes) {
      if (pred(c)) return c;
      const hit = c.find(pred);
      if (hit) return hit;
    }
    return null;
  }

  /** The React props React stored on this node at its last commit. */
  reactProps(): Record<string, unknown> {
    const key = Object.keys(this).find((k) => k.startsWith('__reactProps$'));
    return key ? ((this as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
  }
}

function makeContainer(): HostNode {
  const document = new HostNode(9, '#document', null);
  return document.createElement('div');
}

/** The switch, by its ARIA role — the same handle a browser test would use. */
function findSwitch(container: HostNode): HostNode {
  const node = container.find((n) => n.nodeType === 1 && n.getAttribute('role') === 'switch');
  if (!node) throw new Error('no role="switch" rendered');
  return node;
}

function findAlert(container: HostNode): HostNode | null {
  return container.find((n) => n.nodeType === 1 && n.getAttribute('role') === 'alert');
}

/** Let the pending microtasks (a resolved/rejected API promise) settle inside act. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

interface Mounted {
  container: HostNode;
  root: Root;
}

async function mount(): Promise<Mounted> {
  const container = makeContainer();
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(<AdminAdmitConfig slug="acme" />);
  });
  await settle();
  return { container, root };
}

async function click(node: HostNode): Promise<void> {
  const onClick = node.reactProps()['onClick'];
  if (typeof onClick !== 'function') throw new Error('the switch has no onClick');
  await act(async () => {
    (onClick as () => void)();
  });
  await settle();
}

beforeAll(() => {
  const g = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean; window: { HTMLIFrameElement?: unknown } };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  // React's commit phase asks `window.HTMLIFrameElement` when it records the
  // focused element (`element instanceof win.HTMLIFrameElement`); the node
  // `window` polyfill in jest.setup.ts has no such class, and `instanceof
  // undefined` throws. There is no focus here, so any class will do.
  g.window.HTMLIFrameElement ??= class HTMLIFrameElement {};
});

beforeEach(() => {
  getMock.mockReset();
  setMock.mockReset();
});

// ---- first render (T025) -----------------------------------------------------

describe('AdminAdmitConfig', () => {
  it('renders one compact row on first render: the setting as its own title, an info tip, and the loading state (specs/20261018-ui-overhaul T064)', () => {
    getMock.mockImplementation(() => new Promise(() => undefined));
    const html = renderToStaticMarkup(<AdminAdmitConfig slug="acme" />);
    expect(html).toContain('data-testid="admin-admit-config"');
    expect(html).toContain(`<h2 class="sh-title">${ADMIN_ADMIT_LABEL}</h2>`);
    expect(html).not.toContain('<h1');
    // The paragraph that restated the title is an info tip now.
    expect(html).toContain('aria-label="About direct admission"');
    expect(html).not.toContain('Members never see it either way');
    expect(html).toContain('Loading');
  });

  it('names the toggle exactly as the spec does (FR-009)', () => {
    expect(ADMIN_ADMIT_LABEL).toBe('Admins may admit items directly');
  });
});

// ---- the toggle (PR #2174 review) --------------------------------------------

describe('AdminAdmitConfig toggle', () => {
  let mounted: Mounted | null = null;

  afterEach(async () => {
    if (mounted) {
      const { root } = mounted;
      await act(async () => {
        root.unmount();
      });
      mounted = null;
    }
  });

  it('loads the stored value and shows the switch on', async () => {
    getMock.mockResolvedValue(SETTINGS);
    mounted = await mount();
    const sw = findSwitch(mounted.container);
    expect(getMock).toHaveBeenCalledWith('acme');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(sw.getAttribute('aria-label')).toBe(ADMIN_ADMIT_LABEL);
    expect(mounted.container.textContent).toContain('On: admins can admit a waiting item with a reason');
  });

  it('clicking the switch PATCHes { adminAdmitEnabled: false }, flips optimistically, and settles on the server value', async () => {
    getMock.mockResolvedValue(SETTINGS);
    let resolvePatch: (v: typeof SETTINGS) => void = () => undefined;
    setMock.mockImplementation(() => new Promise((resolve) => { resolvePatch = resolve; }));
    mounted = await mount();
    const { container } = mounted;

    await click(findSwitch(container));

    // The PATCH carries only the field that changed, on this org.
    expect(setMock).toHaveBeenCalledTimes(1);
    expect(setMock).toHaveBeenCalledWith('acme', { adminAdmitEnabled: false });
    // Optimistic: the switch is already off while the request is in flight,
    // and disabled so a second click cannot race the first.
    expect(findSwitch(container).getAttribute('aria-checked')).toBe('false');
    expect(findSwitch(container).getAttribute('disabled')).toBe('');
    expect(container.textContent).toContain('Off: items enter only by the room’s vote');
    expect(findAlert(container)).toBeNull();

    await act(async () => {
      resolvePatch({ ...SETTINGS, adminAdmitEnabled: false });
    });
    await settle();

    expect(findSwitch(container).getAttribute('aria-checked')).toBe('false');
    expect(findSwitch(container).getAttribute('disabled')).toBeNull();
    expect(findAlert(container)).toBeNull();
  });

  it('reverts to the previous value and shows the error when the PATCH is refused', async () => {
    getMock.mockResolvedValue(SETTINGS);
    setMock.mockRejectedValue(new Error('You must be an organization admin to change governance settings.'));
    mounted = await mount();
    const { container } = mounted;

    await click(findSwitch(container));

    expect(setMock).toHaveBeenCalledWith('acme', { adminAdmitEnabled: false });
    // Reverted: on again, re-enabled, and the refusal is shown as an alert.
    expect(findSwitch(container).getAttribute('aria-checked')).toBe('true');
    expect(findSwitch(container).getAttribute('disabled')).toBeNull();
    expect(container.textContent).toContain('On: admins can admit a waiting item with a reason');
    const alert = findAlert(container);
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toContain('You must be an organization admin to change governance settings.');
  });
});
