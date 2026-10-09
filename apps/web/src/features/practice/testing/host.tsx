// testing/host.tsx: what the practice component tests mount onto.
//
// No jsdom or test renderer is installed in this repo. The convention
// (`features/auth/CliAuthHandoff.test.tsx`, `libs/org-ui/src/admin/
// AdminAdmitConfig.test.tsx`) is to mount through `react-dom/client` onto a
// minimal host node: just the DOM operations React's commit phase performs,
// with clicks delivered by calling the element's own React handler. This is
// that host, written once for the three practice suites, plus the fixtures
// they share.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RunView, ScenarioCard } from '../api';

export class HostNode {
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
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  addEventListener(): void {
    /* inert: events are delivered through React's own props */
  }
  removeEventListener(): void {
    /* inert */
  }
  focus(): void {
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

  /** The props React last rendered this element with. */
  reactProps(): Record<string, unknown> {
    const key = Object.keys(this).find((k) => k.startsWith('__reactProps$'));
    return key ? ((this as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
  }
}

export function byTestId(root: HostNode, id: string): HostNode | null {
  return root.find((n) => n.nodeType === 1 && n.getAttribute('data-testid') === id);
}

export function allByTestIdPrefix(root: HostNode, prefix: string): HostNode[] {
  return root.findAll((n) => n.nodeType === 1 && (n.getAttribute('data-testid') ?? '').startsWith(prefix));
}

export function byText(root: HostNode, tag: string, text: string): HostNode | null {
  return root.find((n) => n.nodeType === 1 && n.tagName === tag.toUpperCase() && n.textContent.trim() === text);
}

/** True while jest's fake timers are installed (they mark the functions they replace). */
function timersAreFake(): boolean {
  return typeof (setTimeout as unknown as { clock?: unknown }).clock !== 'undefined';
}

/**
 * Let resolved promises and what they cause land. TanStack Query hands results
 * to React on a zero-delay timer, so with real timers this also waits one
 * turn of the timer queue; under fake timers the test advances the clock.
 */
export async function settle(rounds = 8): Promise<void> {
  await act(async () => {
    for (let i = 0; i < rounds; i++) await Promise.resolve();
    if (!timersAreFake()) {
      await new Promise((r) => setTimeout(r, 0));
      for (let i = 0; i < rounds; i++) await Promise.resolve();
    }
  });
}

function handler(node: HostNode | null, name: string): (...args: unknown[]) => unknown {
  if (!node) throw new Error(`no such element rendered (wanted its ${name})`);
  const fn = node.reactProps()[name];
  if (typeof fn !== 'function') throw new Error(`the element has no ${name}`);
  return fn as (...args: unknown[]) => unknown;
}

export async function click(node: HostNode | null): Promise<void> {
  const onClick = handler(node, 'onClick');
  if (node!.hasAttribute('disabled')) throw new Error('the element is disabled');
  await act(async () => {
    onClick({ preventDefault() {}, defaultPrevented: false, button: 0, currentTarget: node, target: node });
  });
  await settle();
}

export async function change(node: HostNode | null): Promise<void> {
  const onChange = handler(node, 'onChange');
  await act(async () => {
    onChange({ target: node, currentTarget: node });
  });
  await settle();
}

export async function keyDown(node: HostNode | null, key: string): Promise<void> {
  const onKeyDown = handler(node, 'onKeyDown');
  await act(async () => {
    onKeyDown({ key, shiftKey: false, preventDefault() {} });
  });
  await settle();
}

export interface Mounted {
  container: HostNode;
  root: Root;
  client: QueryClient;
  render(ui: React.ReactElement): Promise<void>;
  unmount(): Promise<void>;
}

/** Mount under a fresh query client (no retries, so a failure is a failure at once). */
export async function mount(ui: React.ReactElement): Promise<Mounted> {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // React's commit asks `x instanceof window.HTMLIFrameElement` while it saves the selection.
  const win = (globalThis as unknown as { window: { HTMLIFrameElement?: unknown } }).window;
  win.HTMLIFrameElement ??= class HTMLIFrameElement {};
  const document = new HostNode(9, '#document', null);
  const container = document.createElement('div');
  const root = createRoot(container as unknown as Element);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const render = async (next: React.ReactElement): Promise<void> => {
    await act(async () => {
      root.render(<QueryClientProvider client={client}>{next}</QueryClientProvider>);
    });
    await settle();
  };
  await render(ui);
  return {
    container,
    root,
    client,
    render,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      client.clear();
    },
  };
}

// ---- fixtures ---------------------------------------------------------------

export function scenario(over: Partial<ScenarioCard> = {}): ScenarioCard {
  return {
    key: 'one-bad-value',
    title: 'One bad value',
    premise: 'Checkout started failing in one region right after a release, then everywhere.',
    level: 'easy',
    kind: 'Deploy and config',
    alertSource: 'CloudWatch alarm',
    minutes: 15,
    people: '1 to 2',
    needs: 'A terminal with the AWS CLI, or a coding agent that has one.',
    exercises: ['Finding the change that matters among two', 'Reading the first error after a deploy'],
    guided: true,
    available: true,
    ...over,
  };
}

export const SCENARIOS: ScenarioCard[] = [
  scenario(),
  scenario({
    key: 'expired-overnight',
    title: 'Expired overnight',
    premise: 'The site is unreachable for some clients since midnight.',
    kind: 'Expiry',
    alertSource: 'PagerDuty page',
    minutes: 10,
    people: '1',
    exercises: [],
    available: false,
  }),
  scenario({
    key: 'slow-not-down',
    title: 'Slow, not down',
    premise: 'Payments take twelve seconds.',
    level: 'medium',
    kind: 'Dependency',
    alertSource: 'PagerDuty page',
    minutes: 25,
    people: '2',
    guided: false,
    available: false,
  }),
  scenario({
    key: 'everything-is-red',
    title: 'Everything is red at once',
    premise: 'Checkout and the catalog are failing in every region.',
    level: 'hard',
    kind: 'Network',
    alertSource: 'CloudWatch alarm',
    minutes: 45,
    people: '2 or more',
    guided: false,
  }),
];

export const EXPLANATION = [
  'A sandbox is built for your team and the incident is loaded into it.',
  'An alert fires and a real room opens. Nothing real can break.',
];

export const ENV_BLOCK = [
  'export AWS_ENDPOINT_URL=https://sandbox.landfalls.test',
  'export AWS_ACCESS_KEY_ID=418204776193',
  'export AWS_SECRET_ACCESS_KEY=test',
  'export AWS_DEFAULT_REGION=us-east-1',
].join('\n');

export function run(over: Partial<RunView> = {}): RunView {
  return {
    id: 'run-1',
    scenario: scenario(),
    state: 'running',
    failure: null,
    startedBy: { id: 'u-dana', name: 'Dana' },
    startedAt: '2026-10-02T10:30:00.000Z',
    solvedAt: null,
    endedAt: null,
    incidentId: 'inc-172',
    incidentDisplayId: 'Acme 172',
    roomUrl: 'https://app.landfalls.test/?warroom=1&slug=acme&incident=inc-172',
    sandbox: {
      endpoint: 'https://sandbox.landfalls.test',
      region: 'us-east-1',
      accessKeyId: '418204776193',
      secretAccessKey: 'test',
      envBlock: ENV_BLOCK,
    },
    briefing: ['Checkout is failing for customers.', 'Find what changed and put it right.'],
    guidedSteps: [
      { title: 'Size it', do: 'Ask where it is failing and since when.', why: 'Scope comes before cause.' },
      {
        title: 'Find what changed',
        do: 'Ask Beacon what was deployed around the time the errors began.',
        why: 'Most incidents follow a change.',
        notice: 'Two things changed in the same minute.',
        prompt: '@Beacon what changed around the time 5xx started?',
      },
    ],
    hints: { opened: ['Which region failed first?'], total: 3 },
    vitals: [
      { label: 'Healthy hosts', value: '2 of 6', tone: 'bad' },
      { label: 'Error rate', value: '12%', tone: 'warn' },
    ],
    debrief: null,
    ...over,
  };
}

export function preparing(over: Partial<RunView> = {}): RunView {
  return run({ state: 'preparing', incidentId: null, incidentDisplayId: null, roomUrl: null, sandbox: null, ...over });
}

export const DEBRIEF = {
  cause: { title: 'A config value left checkout unable to start.', detail: 'The pool size was zero.' },
  fix: { title: 'Upload the file with a pool size above zero.', detail: 'The hosts restarted one at a time.' },
  falseLeads: [{ title: 'The marketing-site deploy.', detail: 'It landed in the same minute.' }],
  takeaways: ['The canary gate looked at the global error rate.'],
};
