// useScrollFade — specs/20261018-ui-overhaul (T040). A capped, scrolling body (the log
// view) used to clip its last line mid-text with no sign there was more. The card now
// fades the bottom edge while the body is scrollable and not yet at its end; the fade
// itself is CSS (`.wg-log[data-scrollable='true'][data-at-end='false']`), this only
// reports the two facts it needs. Safe without a DOM (string rendering, node jest):
// both are false, so the server markup never fades.
import React from 'react';

export interface ScrollFade<T extends HTMLElement> {
  ref: React.RefObject<T>;
  /** Content is taller than the box. */
  scrollable: boolean;
  /** The scroll position is at (or within a pixel or two of) the end. */
  atEnd: boolean;
  onScroll: () => void;
}

/** Pure: the two facts for given geometry. Exported for the unit test. */
export function scrollFadeState(scrollHeight: number, clientHeight: number, scrollTop: number): { scrollable: boolean; atEnd: boolean } {
  const scrollable = scrollHeight > clientHeight + 1;
  return { scrollable, atEnd: !scrollable || scrollTop + clientHeight >= scrollHeight - 2 };
}

export function useScrollFade<T extends HTMLElement>(): ScrollFade<T> {
  const ref = React.useRef<T>(null);
  const [state, setState] = React.useState({ scrollable: false, atEnd: true });
  const measure = React.useCallback((): void => {
    const el = ref.current;
    if (!el) return;
    const next = scrollFadeState(el.scrollHeight, el.clientHeight, el.scrollTop);
    setState((cur) => (cur.scrollable === next.scrollable && cur.atEnd === next.atEnd ? cur : next));
  }, []);
  // Every render: lines arrive without the box changing size, so a ResizeObserver alone would miss them.
  React.useEffect(measure);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  return { ref, scrollable: state.scrollable, atEnd: state.atEnd, onScroll: measure };
}
