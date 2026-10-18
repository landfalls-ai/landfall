// layers.ts: which Escape presses a Radix layer yields. No jsdom in this repo, so
// the predicate is tested with stand-ins for elements that answer `closest`.
import { INNER_LAYER_SELECTOR, isInsideInnerLayer, yieldEscapeToInnerLayer } from './layers';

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

function escapeEvent(target: EventTarget | null): KeyboardEvent & { prevented: boolean } {
  const ev = {
    target,
    prevented: false,
    preventDefault(): void {
      this.prevented = true;
    },
  };
  return ev as unknown as KeyboardEvent & { prevented: boolean };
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
