// ChatQuestionGraceConfig.test.tsx — specs/20260921-101054-war-room-chat-context
// (FR-021 / T034). Same conventions as `AdminAdmitConfig.test.tsx`: Jest +
// `renderToStaticMarkup` for the first render, and the interaction cases mounted
// through `react-dom/client` onto a minimal host node (this repo installs neither
// jsdom nor a test renderer). Events are delivered by calling the element's React
// props; what is asserted is the PATCH sent, the optimistic state, the revert and
// the error.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

jest.mock('../api', () => ({
  DEFAULT_CHAT_QUESTION_GRACE_MS: 20_000,
  getGovernanceSettings: jest.fn(() => new Promise(() => undefined)),
  setGovernanceSettings: jest.fn(),
}));

import { getGovernanceSettings, setGovernanceSettings } from '../api';
import {
  CHAT_QUESTION_GRACE_DEFAULT_LABEL,
  CHAT_QUESTION_GRACE_LABEL,
  CHAT_QUESTION_GRACE_SAVE_NOTE,
  ChatQuestionGraceConfig,
  formatGraceSeconds,
  parseGraceSeconds,
} from './ChatQuestionGraceConfig';

const getMock = getGovernanceSettings as jest.MockedFunction<typeof getGovernanceSettings>;
const setMock = setGovernanceSettings as jest.MockedFunction<typeof setGovernanceSettings>;

const SETTINGS = {
  retractionDeliveryMode: 'urgency-routing' as const,
  retractionDeliveryModes: ['urgency-routing' as const],
  adminAdmitEnabled: true,
  chatQuestionGraceMs: null as number | null,
};

// ---- a minimal host tree for react-dom/client ------------------------------

class HostNode {
  readonly childNodes: HostNode[] = [];
  parentNode: HostNode | null = null;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  nodeValue = '';
  namespaceURI: string | null = null;
  // React writes `value`/`disabled` etc. as properties on input/button hosts.
  value = '';
  disabled = false;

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
    /* inert: events are delivered through React's own props */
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

function makeContainer(): HostNode {
  const document = new HostNode(9, '#document', null);
  return document.createElement('div');
}

function findInput(container: HostNode): HostNode {
  const node = container.find((n) => n.nodeType === 1 && n.tagName === 'INPUT');
  if (!node) throw new Error('no <input> rendered');
  return node;
}

function findDefaultButton(container: HostNode): HostNode {
  // The info tip beside the title is a button too: the reset control is the one named for the default.
  const node = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === CHAT_QUESTION_GRACE_DEFAULT_LABEL);
  if (!node) throw new Error('no reset <button> rendered');
  return node;
}

function findAlert(container: HostNode): HostNode | null {
  return container.find((n) => n.nodeType === 1 && n.getAttribute('role') === 'alert');
}

function statusText(container: HostNode): string {
  return container.find((n) => n.nodeType === 1 && n.getAttribute('data-testid') === 'chat-question-grace-status')?.textContent ?? '';
}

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
    root.render(<ChatQuestionGraceConfig slug="acme" />);
  });
  await settle();
  return { container, root };
}

/** Type a value and leave the field: the component commits on blur. */
async function typeAndBlur(container: HostNode, value: string): Promise<void> {
  const input = findInput(container);
  const onChange = input.reactProps()['onChange'] as (e: { target: { value: string } }) => void;
  await act(async () => {
    onChange({ target: { value } });
  });
  const onBlur = findInput(container).reactProps()['onBlur'] as () => void;
  await act(async () => {
    onBlur();
  });
  await settle();
}

async function clickDefault(container: HostNode): Promise<void> {
  const onClick = findDefaultButton(container).reactProps()['onClick'] as () => void;
  await act(async () => {
    onClick();
  });
  await settle();
}

beforeAll(() => {
  const g = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean; window: { HTMLIFrameElement?: unknown } };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.window.HTMLIFrameElement ??= class HTMLIFrameElement {};
});

beforeEach(() => {
  getMock.mockReset();
  setMock.mockReset();
});

// ---- pure helpers -------------------------------------------------------------

describe('ChatQuestionGraceConfig helpers', () => {
  it('parses whole seconds into milliseconds, clamped to 0..600, and empty as the default', () => {
    expect(parseGraceSeconds('45')).toBe(45_000);
    expect(parseGraceSeconds(' 7.6 ')).toBe(8_000);
    expect(parseGraceSeconds('-3')).toBe(0);
    expect(parseGraceSeconds('9999')).toBe(600_000);
    expect(parseGraceSeconds('')).toBeNull();
    expect(parseGraceSeconds('abc')).toBeNull();
  });

  it('formats milliseconds as the seconds the field shows, and the default as empty', () => {
    expect(formatGraceSeconds(20_000)).toBe('20');
    expect(formatGraceSeconds(null)).toBe('');
    expect(formatGraceSeconds(undefined)).toBe('');
  });

  it('names the field and the default control as the spec does (FR-021)', () => {
    expect(CHAT_QUESTION_GRACE_LABEL).toBe('Reply to unanswered questions after');
    expect(CHAT_QUESTION_GRACE_DEFAULT_LABEL).toBe('Use default (20 s)');
  });
});

// ---- first render -------------------------------------------------------------

describe('ChatQuestionGraceConfig', () => {
  it('renders one compact row on first render: an h2, an info tip and the loading state (specs/20261018-ui-overhaul T064, T066)', () => {
    getMock.mockImplementation(() => new Promise(() => undefined));
    const html = renderToStaticMarkup(<ChatQuestionGraceConfig slug="acme" />);
    expect(html).toContain('data-testid="chat-question-grace-config"');
    expect(html).toContain('<h2 class="sh-title">Unanswered questions</h2>');
    expect(html).not.toContain('<h1');
    expect(html).toContain('aria-label="About unanswered questions"');
    // The paragraph moved into the info tip.
    expect(html).not.toContain('always answers when it is mentioned');
    expect(html).toContain('Loading');
  });
});

// ---- the field ----------------------------------------------------------------

describe('ChatQuestionGraceConfig field', () => {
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

  it('shows the default when the organization has not set a value', async () => {
    getMock.mockResolvedValue(SETTINGS);
    mounted = await mount();
    const { container } = mounted;
    expect(getMock).toHaveBeenCalledWith('acme');
    expect(findInput(container).reactProps()['value']).toBe('');
    expect(findInput(container).getAttribute('placeholder')).toBe('20');
    expect(findInput(container).getAttribute('aria-label')).toBe(CHAT_QUESTION_GRACE_LABEL);
    expect(statusText(container)).toBe('Default: 20 s');
    // Already on the default: the reset control has nothing to do.
    expect(findDefaultButton(container).reactProps()['disabled']).toBe(true);
  });

  it('says the field saves as it is left, because this card has no Save of its own', async () => {
    getMock.mockResolvedValue(SETTINGS);
    mounted = await mount();
    expect(CHAT_QUESTION_GRACE_SAVE_NOTE).toBe('Saved as you leave the field.');
    expect(mounted.container.textContent).toContain(CHAT_QUESTION_GRACE_SAVE_NOTE);
  });

  it('when the setting cannot be read it draws no field (it would show the default as the stored value), and Retry reads again', async () => {
    getMock.mockRejectedValueOnce(new Error('Landfall is briefly unavailable.')).mockResolvedValue(SETTINGS);
    mounted = await mount();
    const { container } = mounted;
    expect(container.find((n) => n.nodeType === 1 && n.tagName === 'INPUT')).toBeNull();
    expect(findAlert(container)?.textContent).toContain('Landfall is briefly unavailable.');
    expect(container.textContent).not.toContain(CHAT_QUESTION_GRACE_SAVE_NOTE);
    const retry = container.find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === 'Retry');
    expect(retry).not.toBeNull();
    await act(async () => {
      (retry?.reactProps()['onClick'] as () => void)();
    });
    await settle();
    expect(getMock).toHaveBeenCalledTimes(2);
    expect(findInput(container).getAttribute('placeholder')).toBe('20');
    expect(findAlert(container)).toBeNull();
  });

  it('treats a server that predates the field (no chatQuestionGraceMs) as the default', async () => {
    const { chatQuestionGraceMs: _omit, ...legacy } = SETTINGS;
    void _omit;
    getMock.mockResolvedValue(legacy as typeof SETTINGS);
    mounted = await mount();
    expect(statusText(mounted.container)).toBe('Default: 20 s');
  });

  it('typing 45 and leaving the field PATCHes { chatQuestionGraceMs: 45000 }, optimistically, then settles on the server value', async () => {
    getMock.mockResolvedValue(SETTINGS);
    let resolvePatch: (v: typeof SETTINGS) => void = () => undefined;
    setMock.mockImplementation(() => new Promise((resolve) => { resolvePatch = resolve; }));
    mounted = await mount();
    const { container } = mounted;

    await typeAndBlur(container, '45');

    expect(setMock).toHaveBeenCalledTimes(1);
    expect(setMock).toHaveBeenCalledWith('acme', { chatQuestionGraceMs: 45_000 });
    // Optimistic: the status already reads 45 s while the request is in flight,
    // and the field is disabled so a second edit cannot race the first.
    expect(statusText(container)).toBe('45 s');
    expect(findInput(container).reactProps()['disabled']).toBe(true);
    expect(findAlert(container)).toBeNull();

    await act(async () => {
      resolvePatch({ ...SETTINGS, chatQuestionGraceMs: 45_000 });
    });
    await settle();

    expect(statusText(container)).toBe('45 s');
    expect(findInput(container).reactProps()['value']).toBe('45');
    expect(findInput(container).reactProps()['disabled']).toBe(false);
    expect(findDefaultButton(container).reactProps()['disabled']).toBe(false);
  });

  it('clamps an out-of-range value before sending it', async () => {
    getMock.mockResolvedValue(SETTINGS);
    setMock.mockImplementation(async (_slug, patch) => ({ ...SETTINGS, chatQuestionGraceMs: patch.chatQuestionGraceMs ?? null }));
    mounted = await mount();
    await typeAndBlur(mounted.container, '5000');
    expect(setMock).toHaveBeenCalledWith('acme', { chatQuestionGraceMs: 600_000 });
    expect(findInput(mounted.container).reactProps()['value']).toBe('600');
  });

  it('leaving the field with the stored value unchanged sends nothing', async () => {
    getMock.mockResolvedValue({ ...SETTINGS, chatQuestionGraceMs: 30_000 });
    mounted = await mount();
    await typeAndBlur(mounted.container, '30');
    expect(setMock).not.toHaveBeenCalled();
  });

  it('"use default" PATCHes { chatQuestionGraceMs: null }', async () => {
    getMock.mockResolvedValue({ ...SETTINGS, chatQuestionGraceMs: 30_000 });
    setMock.mockResolvedValue({ ...SETTINGS, chatQuestionGraceMs: null });
    mounted = await mount();
    const { container } = mounted;
    expect(statusText(container)).toBe('30 s');

    await clickDefault(container);

    expect(setMock).toHaveBeenCalledWith('acme', { chatQuestionGraceMs: null });
    expect(statusText(container)).toBe('Default: 20 s');
    expect(findInput(container).reactProps()['value']).toBe('');
  });

  it('reverts to the previous value and shows the error when the PATCH is refused', async () => {
    getMock.mockResolvedValue({ ...SETTINGS, chatQuestionGraceMs: 30_000 });
    setMock.mockRejectedValue(new Error('You must be an organization admin to change governance settings.'));
    mounted = await mount();
    const { container } = mounted;

    await typeAndBlur(container, '45');

    expect(setMock).toHaveBeenCalledWith('acme', { chatQuestionGraceMs: 45_000 });
    expect(statusText(container)).toBe('30 s');
    expect(findInput(container).reactProps()['value']).toBe('30');
    expect(findInput(container).reactProps()['disabled']).toBe(false);
    const alert = findAlert(container);
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toContain('You must be an organization admin to change governance settings.');
  });
});
