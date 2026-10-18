// layers.ts: which Escape presses a Radix layer yields. No jsdom in this repo, so
// the predicate is tested with stand-ins for elements that answer `closest` and `contains`.
import { INNER_LAYER_SELECTOR, escapeThisLayer, isInsideInnerLayer, yieldEscapeToInnerLayer } from './layers';

/** An element stand-in whose `closest` matches when the selector lists `hit`. */
function element(hit: string | null): EventTarget {
  return {
    closest: (selector: string) =>
      hit !== null &&
      selector
        .split(',')
        .map((s) => s.trim())
        .includes(hit)
        ? {}
        : null,
  } as unknown as EventTarget;
}

interface Tree {
  parent: Tree | null;
  marks: string[];
  closest: (selector: string) => Tree | null;
  contains: (other: unknown) => boolean;
}

/** A node in a small stand-in tree: `closest` walks up the parents, `contains` asks whether it is an ancestor-or-self. */
function node(parent: Tree | null, ...marks: string[]): Tree {
  const self: Tree = {
    parent,
    marks,
    closest(selector) {
      const wanted = selector.split(',').map((s) => s.trim());
      for (let n: Tree | null = self; n; n = n.parent) if (n.marks.some((m) => wanted.includes(m))) return n;
      return null;
    },
    contains(other) {
      for (let n = other as Tree | null; n; n = n.parent) if (n === self) return true;
      return false;
    },
  };
  return self;
}

function escapeEvent(target: EventTarget | null): KeyboardEvent & { prevented: boolean; stopped: boolean } {
  const ev = {
    target,
    prevented: false,
    stopped: false,
    get defaultPrevented(): boolean {
      return this.prevented;
    },
    preventDefault(): void {
      this.prevented = true;
    },
    stopPropagation(): void {
      this.stopped = true;
    },
  };
  return ev as unknown as KeyboardEvent & { prevented: boolean; stopped: boolean };
}

describe('isInsideInnerLayer', () => {
  it('names the ds Menu list and the data-ds-layer attribute', () => {
    expect(INNER_LAYER_SELECTOR).toBe('.ds-menu, [data-ds-layer]');
  });

  it('is true inside a Menu list or a marked layer', () => {
    expect(isInsideInnerLayer(element('.ds-menu'))).toBe(true);
    expect(isInsideInnerLayer(element('[data-ds-layer]'))).toBe(true);
  });

  it('is false elsewhere in the dialog', () => {
    expect(isInsideInnerLayer(element(null))).toBe(false);
  });

  it('is false for no target and for a target that is not an element', () => {
    expect(isInsideInnerLayer(null)).toBe(false);
    expect(isInsideInnerLayer({} as unknown as EventTarget)).toBe(false);
  });

  describe('given the Radix layer element', () => {
    // A SidePanel (marked) holds a Popover whose content is the Radix layer, in place.
    const sidePanel = node(null, '[data-ds-layer]');
    const popover = node(sidePanel);
    const inPopover = node(popover);

    it('does not count a marked layer AROUND the Radix layer, so a Popover in a SidePanel closes', () => {
      expect(isInsideInnerLayer(inPopover as unknown as EventTarget, popover)).toBe(false);
      // Focus still on the trigger, which sits in the panel but outside the popover content.
      const trigger = node(sidePanel);
      expect(isInsideInnerLayer(trigger as unknown as EventTarget, popover)).toBe(false);
    });

    it('counts a marked layer INSIDE the Radix layer', () => {
      const menu = node(popover, '.ds-menu');
      const item = node(menu);
      expect(isInsideInnerLayer(item as unknown as EventTarget, popover)).toBe(true);
      const marked = node(popover, '[data-ds-layer]');
      expect(isInsideInnerLayer(node(marked) as unknown as EventTarget, popover)).toBe(true);
    });

    it('does not count the Radix layer itself when it carries the mark', () => {
      const marked = node(sidePanel, '[data-ds-layer]');
      expect(isInsideInnerLayer(node(marked) as unknown as EventTarget, marked)).toBe(false);
    });

    it('still counts any marked layer when no element is given or the element is not attached yet', () => {
      expect(isInsideInnerLayer(inPopover as unknown as EventTarget)).toBe(true);
      expect(isInsideInnerLayer(inPopover as unknown as EventTarget, null)).toBe(true);
    });
  });
});

describe('yieldEscapeToInnerLayer', () => {
  it('prevents the default when the key went to an inner layer, so Radix does not dismiss', () => {
    const ev = escapeEvent(element('.ds-menu'));
    yieldEscapeToInnerLayer(ev);
    expect(ev.prevented).toBe(true);
  });

  it('leaves Escape alone elsewhere, so the Radix layer closes as before', () => {
    const ev = escapeEvent(element(null));
    yieldEscapeToInnerLayer(ev);
    expect(ev.prevented).toBe(false);
    const none = escapeEvent(null);
    yieldEscapeToInnerLayer(none);
    expect(none.prevented).toBe(false);
  });
});

describe('escapeThisLayer', () => {
  it('a Popover inside a SidePanel closes and stops the key, so the panel stays open', () => {
    const sidePanel = node(null, '[data-ds-layer]');
    const popover = node(sidePanel);
    const ev = escapeEvent(node(popover) as unknown as EventTarget);
    expect(escapeThisLayer(ev, popover)).toBe(true);
    expect(ev.prevented).toBe(false);
    expect(ev.stopped).toBe(true);
  });

  it('a Menu inside the Radix layer still gets the key first when the layer element is given', () => {
    const popover = node(node(null, '[data-ds-layer]'));
    const ev = escapeEvent(node(node(popover, '.ds-menu')) as unknown as EventTarget);
    expect(escapeThisLayer(ev, popover)).toBe(false);
    expect(ev.prevented).toBe(true);
    expect(ev.stopped).toBe(false);
  });

  it('closes this layer and stops the key, so a hand-rolled dialog around a tip stays open', () => {
    const ev = escapeEvent(element(null));
    expect(escapeThisLayer(ev)).toBe(true);
    expect(ev.prevented).toBe(false);
    expect(ev.stopped).toBe(true);
  });

  it('yields to an inner layer and lets the key reach it', () => {
    const ev = escapeEvent(element('[data-ds-layer]'));
    expect(escapeThisLayer(ev)).toBe(false);
    expect(ev.prevented).toBe(true);
    expect(ev.stopped).toBe(false);
  });
});
