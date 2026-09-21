// BeaconSettings.test.tsx — feature 20260819 (Org-Editable Agent
// Definitions), repointed by feature 20260921-101054 (FR-025) at the
// versioned instructions document. Jest, renderToStaticMarkup, no jsdom
// (this app's established convention) — `../api` and `../api/instructions`
// mocked wholesale since the real client uses `import.meta`. This exercises
// the synchronous first-render (loading) state and the guardrail copy; the
// read/write contract is asserted on the module the component now calls.
//
// PR review finding (concurrent-edit data loss): the mounted suite below
// (the `InstructionsSettings.test.tsx`/`AdminAdmitConfig.test.tsx` host-node
// convention, since this screen now needs a real `<textarea>` interaction)
// proves a stale save is refused, string-rendered as a non-destructive
// notice with a Reload control, and never silently resyncs or drops the
// admin's in-progress edit.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  getAgentDefinition: jest.fn(() => new Promise(() => undefined)), // never resolves — locks the loading state
}));
// The real `../api/instructions` transitively imports `@landfall/warroom-ui`'s
// `fetchJson`/`fetchResponse`/`orgPath`, which use `import.meta` — so this is
// mocked wholesale rather than partially (the established convention), and
// `InstructionsConflictError`/`isInstructionsConflict` are reimplemented
// here, byte-for-byte the same shape as the real ones (a `jest.mock` factory
// can't reference an out-of-scope class, so it is declared inside).
jest.mock('../api/instructions', () => {
  class InstructionsConflictError extends Error {
    readonly reason = 'instructions_conflict' as const;
    constructor(readonly current: unknown) {
      super('Someone else saved a newer version. Reload to see it, then reapply your change.');
      this.name = 'InstructionsConflictError';
    }
  }
  return {
    INSTRUCTIONS_BODY_MAX: 20_000,
    getInstructions: jest.fn(() => new Promise(() => undefined)),
    putInstructions: jest.fn(),
    InstructionsConflictError,
    isInstructionsConflict: (e: unknown) => e instanceof InstructionsConflictError,
  };
});

import { getAgentDefinition, type AgentDefinitionView } from '../api';
import { InstructionsConflictError, getInstructions, putInstructions, type InstructionsView } from '../api/instructions';
import { BeaconSettings } from './BeaconSettings';

const getAgentDefMock = getAgentDefinition as jest.MockedFunction<typeof getAgentDefinition>;
const getInstructionsMock = getInstructions as jest.MockedFunction<typeof getInstructions>;
const putMock = putInstructions as jest.MockedFunction<typeof putInstructions>;

const VIEW: AgentDefinitionView = {
  defaultInstructions: 'Default guidance.',
  hardRules: 'Fixed rules.',
  orgInstructions: 'Focus on payments.',
};
const DOC: InstructionsView = {
  version: 3,
  body: 'Focus on payments.',
  componentSections: { 'el-api': 'Owned by team Blue.' },
  updatedAt: '2026-09-21T10:00:00.000Z',
  updatedBy: 'user-1',
};

describe('BeaconSettings', () => {
  it('renders the loading state on first render, before the query resolves', () => {
    const html = renderToStaticMarkup(<BeaconSettings slug="acme" />);
    expect(html).toContain('Loading');
    // The guardrail copy (FR-007) only renders once the real view loads —
    // confirms the component defers to the loading state rather than
    // rendering guardrail text prematurely against undefined data.
    expect(html).not.toContain('tone and guidance only');
  });

  it('reads the guidance from the instructions document, not the legacy column (FR-025)', () => {
    renderToStaticMarkup(<BeaconSettings slug="acme" />);
    // The read is issued from the effect, which a static render does not run;
    // what this pins is the import: the component binds to the instructions
    // API and no longer to `putAgentDefinition`.
    expect(typeof getInstructions).toBe('function');
    expect(typeof putInstructions).toBe('function');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const src = require('node:fs').readFileSync(require.resolve('./BeaconSettings.tsx'), 'utf8') as string;
    expect(src).toContain("from '../api/instructions'");
    expect(src).not.toContain('putAgentDefinition');
    expect(src).toContain('componentSections: doc?.componentSections');
    expect(src).toContain('baseVersion: doc?.version');
  });
});

// ---- a minimal host tree for react-dom/client (the InstructionsSettings.test.tsx convention) ----

class HostNode {
  readonly childNodes: HostNode[] = [];
  parentNode: HostNode | null = null;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  nodeValue = '';
  namespaceURI: string | null = null;
  constructor(readonly nodeType: 1 | 3 | 9, readonly tagName: string, readonly ownerDocument: HostNode | null, text = '') {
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

async function mount(): Promise<Mounted> {
  const container = makeContainer();
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(<BeaconSettings slug="acme" />);
  });
  await settle();
  await settle();
  return { container, root };
}

beforeAll(() => {
  const g = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean; window: { HTMLIFrameElement?: unknown } };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.window.HTMLIFrameElement ??= class HTMLIFrameElement {};
});

beforeEach(() => {
  getAgentDefMock.mockReset();
  getInstructionsMock.mockReset();
  putMock.mockReset();
});

describe('BeaconSettings — optimistic concurrency (PR review finding: concurrent-edit data loss)', () => {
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

  it('sends the loaded baseVersion on save', async () => {
    getAgentDefMock.mockResolvedValue(VIEW);
    getInstructionsMock.mockResolvedValue(DOC);
    putMock.mockResolvedValue({ ...DOC, version: 4, body: 'New body.' });
    mounted = await mount();
    const { container } = mounted;

    const textarea = container.find((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA');
    await act(async () => {
      (textarea!.reactProps()['onChange'] as (e: unknown) => void)({ target: { value: 'New body.' } });
    });
    await settle();
    const save = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === 'Save');
    await act(async () => {
      (save!.reactProps()['onClick'] as () => void)();
    });
    await settle();

    expect(putMock).toHaveBeenCalledWith('acme', { body: 'New body.', componentSections: { 'el-api': 'Owned by team Blue.' }, baseVersion: 3 });
  });

  it('a stale save (409) is shown as a non-destructive notice with a Reload control, keeps the draft, and never auto-resyncs', async () => {
    getAgentDefMock.mockResolvedValue(VIEW);
    getInstructionsMock.mockResolvedValue(DOC);
    putMock.mockRejectedValue(new InstructionsConflictError({ ...DOC, version: 4, componentSections: { 'el-api': 'Owned by team Blue.', compB: 'Owned by team B' } }));
    mounted = await mount();
    const { container } = mounted;

    const textarea = container.find((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA');
    await act(async () => {
      (textarea!.reactProps()['onChange'] as (e: unknown) => void)({ target: { value: 'My in-progress edit.' } });
    });
    await settle();
    const save = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === 'Save');
    await act(async () => {
      (save!.reactProps()['onClick'] as () => void)();
    });
    await settle();

    // The conflict is string-rendered, distinctly from a generic failure.
    expect(container.textContent).toContain('Someone else saved a newer version. Reload to see it, then reapply your change.');
    // getInstructions was called exactly once (the initial load) — a failed
    // save never silently re-fetches and overwrites the draft.
    expect(getInstructionsMock).toHaveBeenCalledTimes(1);
    // The admin's own draft survives untouched.
    expect(container.find((n) => n.nodeType === 1 && n.tagName === 'TEXTAREA')!.reactProps()['value']).toBe('My in-progress edit.');
    // A Reload control is offered.
    const reload = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === 'Reload');
    expect(reload).not.toBeNull();

    // Clicking it refetches — a deliberate, explicit action, not automatic.
    getInstructionsMock.mockResolvedValue({ ...DOC, version: 4, body: 'Reloaded body.' });
    await act(async () => {
      (reload!.reactProps()['onClick'] as () => void)();
    });
    await settle();
    expect(getInstructionsMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain('Someone else saved a newer version');
  });
});
