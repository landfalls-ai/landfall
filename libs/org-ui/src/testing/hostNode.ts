// hostNode — a minimal DOM host for mounting a React tree under Jest in this repo, which installs
// neither jsdom nor a test renderer (specs/20261018-ui-overhaul). It is the host
// `admin/AdminAdmitConfig.test.tsx` established, written once for the suites that mount a screen
// to drive it: just the DOM operations React's commit phase performs on a node (create, append,
// insert, remove, set and remove attribute, text content, an inert listener) plus the few a
// menu or a focus return calls (`focus`, `blur`, `contains`). A click is delivered by calling the
// element's own React handler (`reactProps()['onClick']`), not through an event system this host
// does not have. Tests only: nothing in the app imports this.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

export class HostNode {
  readonly childNodes: HostNode[] = [];
  parentNode: HostNode | null = null;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  nodeValue = '';
  namespaceURI: string | null = null;
  // React writes these as properties on input, button, select and option hosts.
  private plainValue = '';
  disabled = false;
  selected = false;
  defaultSelected = false;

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
  /** An option's value is its attribute, else its text, as in a browser. */
  get value(): string {
    if (this.tagName === 'OPTION') return this.attributes.get('value') ?? this.textContent;
    return this.plainValue;
  }
  set value(v: string) {
    if (this.tagName === 'OPTION') this.attributes.set('value', String(v));
    else this.plainValue = v;
  }
  /** A select's options, which React walks to apply `value`. */
  get options(): HostNode[] {
    return this.findAll((n) => n.nodeType === 1 && n.tagName === 'OPTION');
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
  focus(): void {
    /* no focus model */
  }
  blur(): void {
    /* no focus model */
  }
  /** Only `[attr="value"]`, which is all a menu asks for. */
  querySelectorAll(selector: string): HostNode[] {
    const m = /^\[([\w-]+)="([^"]*)"\]$/.exec(selector);
    if (!m) throw new Error(`HostNode.querySelectorAll supports only [attr="value"], got ${selector}`);
    return this.findAll((n) => n.nodeType === 1 && n.getAttribute(m[1]) === m[2]);
  }
  contains(other: HostNode | null): boolean {
    return other !== null && (other === this || this.childNodes.some((c) => c.contains(other)));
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
  findAll(pred: (n: HostNode) => boolean, out: HostNode[] = []): HostNode[] {
    for (const c of this.childNodes) {
      if (pred(c)) out.push(c);
      c.findAll(pred, out);
    }
    return out;
  }

  /** The React props React stored on this node at its last commit. */
  reactProps(): Record<string, unknown> {
    const key = Object.keys(this).find((k) => k.startsWith('__reactProps$'));
    return key ? ((this as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
  }
}

export function makeContainer(): HostNode {
  const document = new HostNode(9, '#document', null);
  return document.createElement('div');
}

export const isEl = (n: HostNode): boolean => n.nodeType === 1;
export const byTag = (container: HostNode, tag: string): HostNode[] => container.findAll((n) => isEl(n) && n.tagName === tag.toUpperCase());
export const byTestId = (container: HostNode, id: string): HostNode | null =>
  container.find((n) => isEl(n) && n.getAttribute('data-testid') === id);
export const byRole = (container: HostNode, role: string): HostNode[] => container.findAll((n) => isEl(n) && n.getAttribute('role') === role);
export const buttonByText = (container: HostNode, text: string): HostNode | null =>
  container.find((n) => isEl(n) && n.tagName === 'BUTTON' && n.textContent.trim() === text);

/** What React and the components under test ask of `window` and `document`. Call once, in `beforeAll`. */
export function installHostGlobals(): void {
  const g = globalThis as unknown as {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
    window: { HTMLIFrameElement?: unknown };
    document?: unknown;
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  // React's commit phase asks `window.HTMLIFrameElement` when it records the focused element.
  g.window.HTMLIFrameElement ??= class HTMLIFrameElement {};
  // A menu listens on `document` for an outside pointer-down while open.
  g.document ??= { addEventListener: () => undefined, removeEventListener: () => undefined, activeElement: null };
}

/** Let pending microtasks (a resolved or rejected API promise) and one macrotask (React Query
 * schedules its notifications on a zero timeout) settle inside `act`. */
export async function settle(rounds = 3): Promise<void> {
  await act(async () => {
    for (let i = 0; i < rounds; i += 1) await Promise.resolve();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

export interface Mounted {
  container: HostNode;
  root: Root;
}

export async function mountOn(element: React.ReactElement): Promise<Mounted> {
  const container = makeContainer();
  const root = createRoot(container as unknown as Element);
  await act(async () => {
    root.render(element);
  });
  await settle();
  await settle();
  return { container, root };
}

export async function unmount(mounted: Mounted | null): Promise<void> {
  if (!mounted) return;
  await act(async () => {
    mounted.root.unmount();
  });
}

/** Deliver a click by calling the element's React `onClick`. */
export async function click(node: HostNode | null): Promise<void> {
  if (!node) throw new Error('nothing to click');
  const onClick = node.reactProps()['onClick'];
  if (typeof onClick !== 'function') throw new Error('the element has no onClick');
  await act(async () => {
    (onClick as (e: unknown) => void)({ preventDefault: () => undefined, stopPropagation: () => undefined });
  });
  await settle();
}
