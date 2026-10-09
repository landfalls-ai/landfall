// InstructionsSettings.test.tsx — feature 20260921-101054 (T045, FR-025).
// Jest + `renderToStaticMarkup`, no jsdom; the API modules are mocked
// wholesale (the `BeaconSettings.test.tsx` convention). The loaded states
// are reached by mounting through `react-dom/client` onto the minimal host
// node `AdminAdmitConfig.test.tsx` established, so the admin editor and the
// member read-only view are both asserted on real rendered output.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../../api', () => ({
  getArchitectureMap: jest.fn(() => new Promise(() => undefined)),
}));
// `InstructionsConflictError`/`isInstructionsConflict` are reimplemented here
// (a `jest.mock` factory can't reference an out-of-scope class) rather than
// requiring the real `../../api/instructions`, which transitively pulls in
// `@landfall/warroom-ui`'s `import.meta`-using client.
jest.mock('../../api/instructions', () => {
  class InstructionsConflictError extends Error {
    readonly reason = 'instructions_conflict' as const;
    constructor(readonly current: unknown) {
      super('Someone else saved a newer version. Reload to see it, then reapply your change.');
      this.name = 'InstructionsConflictError';
    }
  }
  return {
    INSTRUCTIONS_BODY_MAX: 20_000,
    INSTRUCTIONS_SECTION_MAX: 4_000,
    getInstructions: jest.fn(() => new Promise(() => undefined)),
    putInstructions: jest.fn(),
    listInstructionVersions: jest.fn(() => Promise.resolve([])),
    InstructionsConflictError,
    isInstructionsConflict: (e: unknown) => e instanceof InstructionsConflictError,
  };
});

import { getArchitectureMap } from '../../api';
import { InstructionsConflictError, getInstructions, listInstructionVersions, putInstructions } from '../../api/instructions';
import { INSTRUCTIONS_CONFLICT_MESSAGE, InstructionsSettings, availableComponents, currentVersionLine, isDirty } from './InstructionsSettings';

const getMock = getInstructions as jest.MockedFunction<typeof getInstructions>;
const putMock = putInstructions as jest.MockedFunction<typeof putInstructions>;
const versionsMock = listInstructionVersions as jest.MockedFunction<typeof listInstructionVersions>;
const mapMock = getArchitectureMap as jest.MockedFunction<typeof getArchitectureMap>;

const element = (id: string, title: string, status = 'active') =>
  ({ id, title, status, elementType: 'service', elementKey: `svc:${title}` }) as unknown as Parameters<typeof availableComponents>[0][number];

const VIEW = {
  version: 3,
  body: 'Prioritize the payments service.',
  componentSections: { 'el-1': 'checkout-api owns the cart.' },
  updatedAt: '2026-09-21T10:00:00.000Z',
  updatedBy: 'Maya',
};

// ---- a minimal host tree for react-dom/client -----------------------------

class HostNode {
  readonly childNodes: HostNode[] = [];
  parentNode: HostNode | null = null;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  nodeValue = '';
  namespaceURI: string | null = null;
  // `<select>`/`<option>` support: React's select wrapper walks
  // `node.options` and reads each option's `value`/`disabled`, then sets
  // `selected`; `<textarea>` gets `value`/`defaultValue` set as properties.
  selected = false;
  defaultSelected = false;
  disabled = false;
  constructor(readonly nodeType: 1 | 3 | 9, readonly tagName: string, readonly ownerDocument: HostNode | null, text = '') {
    this.nodeValue = text;
  }
  get value(): string {
    return this.attributes.get('value') ?? this.textContent;
  }
  set value(_v: string) {
    /* React writes a textarea/input value here; the props hold the truth for these tests. */
  }
  get options(): HostNode[] {
    return this.childNodes.filter((c) => c.nodeType === 1 && c.tagName === 'OPTION');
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
    /* inert */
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
  findAll(pred: (n: HostNode) => boolean, out: HostNode[] = []): HostNode[] {
    for (const c of this.childNodes) {
      if (pred(c)) out.push(c);
      c.findAll(pred, out);
    }
    return out;
  }
  reactProps(): Record<string, unknown> {
    const key = Object.keys(this).find((k) => k.startsWith('__reactProps$'));
    return key ? ((this as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
  }
}

function makeContainer(): HostNode {
  const document = new HostNode(9, '#document', null);
  return document.createElement('div');
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

interface Mounted {
  container: HostNode;
  root: Root;
}

async function mount(isAdmin: boolean): Promise<Mounted> {
  const container = makeContainer();
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(<InstructionsSettings slug="acme" isAdmin={isAdmin} />);
  });
  await settle();
  await settle();
  return { container, root };
}

const byTestId = (c: HostNode, id: string): HostNode | null => c.find((n) => n.nodeType === 1 && n.getAttribute('data-testid') === id);

beforeAll(() => {
  const g = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean; window: { HTMLIFrameElement?: unknown } };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.window.HTMLIFrameElement ??= class HTMLIFrameElement {};
});

beforeEach(() => {
  getMock.mockReset();
  putMock.mockReset();
  versionsMock.mockReset();
  mapMock.mockReset();
  versionsMock.mockResolvedValue([]);
  mapMock.mockResolvedValue({ elements: [element('el-1', 'checkout-api'), element('el-2', 'payments-db'), element('el-3', 'gone', 'deleted')], relationships: [], conflicts: [] });
});

describe('InstructionsSettings (first render)', () => {
  it('renders the loading state before the read resolves, for admins and members alike', () => {
    getMock.mockImplementation(() => new Promise(() => undefined));
    for (const isAdmin of [true, false]) {
      const html = renderToStaticMarkup(<InstructionsSettings slug="acme" isAdmin={isAdmin} />);
      expect(html).toContain('data-testid="instructions-settings"');
      expect(html).toContain('Investigation instructions');
      expect(html).toContain('Loading');
      expect(html).not.toContain('<textarea');
    }
  });
});

describe('InstructionsSettings (loaded)', () => {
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

  it('admin: the editor with the body, its counter, the component section, the pick-list and the versions', async () => {
    getMock.mockResolvedValue(VIEW);
    versionsMock.mockResolvedValue([
      { version: 3, actorId: 'Maya', createdAt: '2026-09-21T10:00:00.000Z', bodyLength: 32 },
      { version: 2, actorId: 'Ria', createdAt: '2026-09-20T10:00:00.000Z', bodyLength: 12 },
    ]);
    mounted = await mount(true);
    const { container } = mounted;
    expect(getMock).toHaveBeenCalledWith('acme');
    expect(versionsMock).toHaveBeenCalledWith('acme');
    const card = byTestId(container, 'instructions-settings');
    expect(card?.getAttribute('data-mode')).toBe('admin');
    const areas = container.findAll((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA');
    expect(areas).toHaveLength(2); // the body and one component section
    expect(areas[0].getAttribute('maxLength')).toBe('20000');
    expect(areas[1].getAttribute('maxLength')).toBe('4000');
    expect(byTestId(container, 'instructions-counter')?.textContent).toBe('32/20,000');
    expect(container.textContent).toContain('checkout-api');
    // The pick-list offers the components that do not have a section yet, never a deleted one.
    const options = container.findAll((n) => n.nodeType === 1 && n.tagName === 'OPTION').map((o) => o.textContent);
    expect(options).toContain('payments-db');
    expect(options).not.toContain('checkout-api');
    expect(options).not.toContain('gone');
    expect(container.textContent).toContain('current: v3 · saved by Maya');
    const versions = byTestId(container, 'instructions-versions');
    expect(versions?.textContent).toContain('v3 (current) · saved by Maya');
    expect(versions?.textContent).toContain('v2 · saved by Ria');
    // Nothing changed yet: Save is disabled.
    const save = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === 'Save');
    expect(save?.getAttribute('disabled')).toBe('');
  });

  it('admin: editing enables Save, and Save PUTs the body with the sections preserved', async () => {
    getMock.mockResolvedValue(VIEW);
    putMock.mockResolvedValue({ ...VIEW, version: 4, body: 'Prioritize payments and checkout.' });
    versionsMock.mockResolvedValue([{ version: 4, actorId: 'Maya', createdAt: '', bodyLength: 33 }]);
    mounted = await mount(true);
    const { container } = mounted;
    const body = container.findAll((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA')[0];
    await act(async () => {
      (body.reactProps()['onChange'] as (e: unknown) => void)({ target: { value: 'Prioritize payments and checkout.' } });
    });
    await settle();
    const save = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === 'Save');
    expect(save?.getAttribute('disabled')).toBeNull();
    await act(async () => {
      (save!.reactProps()['onClick'] as () => void)();
    });
    await settle();
    await settle();
    expect(putMock).toHaveBeenCalledWith('acme', {
      body: 'Prioritize payments and checkout.',
      componentSections: { 'el-1': 'checkout-api owns the cart.' },
      baseVersion: 3,
    });
    expect(container.textContent).toContain('Saved as v4.');
    expect(container.textContent).toContain('current: v4');
  });

  it('admin: a refused save is shown and the draft is kept', async () => {
    getMock.mockResolvedValue(VIEW);
    putMock.mockRejectedValue(new Error('You must be an organization admin to change the instructions.'));
    mounted = await mount(true);
    const { container } = mounted;
    const body = container.findAll((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA')[0];
    await act(async () => {
      (body.reactProps()['onChange'] as (e: unknown) => void)({ target: { value: 'changed' } });
    });
    await settle();
    const save = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === 'Save');
    await act(async () => {
      (save!.reactProps()['onClick'] as () => void)();
    });
    await settle();
    const alert = container.find((n) => n.nodeType === 1 && n.getAttribute('role') === 'alert');
    expect(alert?.textContent).toContain('You must be an organization admin');
    // The draft survives the refusal (React keeps the node's current props on it).
    expect(container.findAll((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA')[0].reactProps()['value']).toBe('changed');
  });

  it('admin: a stale save (409) is string-rendered as a distinct, non-destructive notice with a Reload control — the draft is kept, never auto-merged', async () => {
    getMock.mockResolvedValue(VIEW);
    putMock.mockRejectedValue(
      new InstructionsConflictError({ version: 4, body: 'New guidance from admin B.', componentSections: { 'el-1': 'checkout-api owns the cart.', compB: 'Owned by team B' } }),
    );
    mounted = await mount(true);
    const { container } = mounted;
    const body = container.findAll((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA')[0];
    await act(async () => {
      (body.reactProps()['onChange'] as (e: unknown) => void)({ target: { value: 'my in-progress edit' } });
    });
    await settle();
    const save = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === 'Save');
    await act(async () => {
      (save!.reactProps()['onClick'] as () => void)();
    });
    await settle();

    expect(putMock).toHaveBeenCalledWith('acme', {
      body: 'my in-progress edit',
      componentSections: { 'el-1': 'checkout-api owns the cart.' },
      baseVersion: 3,
    });
    expect(container.textContent).toContain(INSTRUCTIONS_CONFLICT_MESSAGE);
    // Distinct from the generic-refusal alert copy — no "resaved" or "Saved" text.
    expect(container.textContent).not.toContain('Saved as v');
    // The draft is untouched — no silent resync, no merge.
    expect(container.findAll((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA')[0].reactProps()['value']).toBe('my in-progress edit');
    expect(getMock).toHaveBeenCalledTimes(1); // the initial load only — no auto-reload
    const reload = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === 'Reload');
    expect(reload).not.toBeNull();

    // Clicking Reload is the explicit, deliberate way out.
    getMock.mockResolvedValue({ version: 4, body: 'New guidance from admin B.', componentSections: { 'el-1': 'checkout-api owns the cart.', compB: 'Owned by team B' } });
    await act(async () => {
      (reload!.reactProps()['onClick'] as () => void)();
    });
    await settle();
    await settle();
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain(INSTRUCTIONS_CONFLICT_MESSAGE);
    expect(container.textContent).toContain('current: v4');
  });

  it('member: read-only — the body and sections as text, no textarea, no Save, no versions call', async () => {
    getMock.mockResolvedValue(VIEW);
    mounted = await mount(false);
    const { container } = mounted;
    const card = byTestId(container, 'instructions-settings');
    expect(card?.getAttribute('data-mode')).toBe('member');
    expect(container.find((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA')).toBeNull();
    expect(container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON')).toBeNull();
    expect(container.textContent).toContain('maintained by the organization');
    expect(container.textContent).toContain('Prioritize the payments service.');
    expect(container.textContent).toContain('checkout-api owns the cart.');
    expect(container.textContent).toContain('current: v3 · saved by Maya');
    expect(versionsMock).not.toHaveBeenCalled();
  });

  it('member: an empty document says so rather than showing a blank', async () => {
    getMock.mockResolvedValue({ version: 0, body: '', componentSections: {} });
    mounted = await mount(false);
    expect(mounted.container.textContent).toContain('No instructions have been written yet.');
    expect(mounted.container.textContent).toContain('No version saved yet');
  });
});

describe('helpers', () => {
  it('currentVersionLine', () => {
    expect(currentVersionLine({ version: 0 })).toBe('No version saved yet');
    expect(currentVersionLine({ version: 2, updatedBy: 'Ria' })).toBe('current: v2 · saved by Ria');
  });
  it('availableComponents excludes deleted elements and ones already sectioned, sorted by title', () => {
    const els = [element('b', 'zeta'), element('a', 'alpha'), element('c', 'gone', 'deleted')];
    expect(availableComponents(els, { b: 'x' }).map((e) => e.title)).toEqual(['alpha']);
  });
  it('isDirty compares the body and the sections', () => {
    const view = { version: 1, body: 'a', componentSections: { x: '1' } };
    expect(isDirty({ body: 'a', sections: { x: '1' } }, view)).toBe(false);
    expect(isDirty({ body: 'b', sections: { x: '1' } }, view)).toBe(true);
    expect(isDirty({ body: 'a', sections: {} }, view)).toBe(true);
  });
});
