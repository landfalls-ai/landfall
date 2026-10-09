// useElementWidth — feature 20260921-092354 (research R2). The measured width
// of an element, kept current by a ResizeObserver. The info panel decides
// docked-vs-overlay from the CANVAS's width, not the viewport's: the chat panel
// shares the row and its width is the viewer's choice (design review finding 2).
// Safe without a DOM (string rendering, node jest): returns `fallback` and
// observes nothing.
import React from 'react';

export function useElementWidth<T extends HTMLElement>(fallback = 0): [React.RefObject<T>, number] {
  const ref = React.useRef<T>(null);
  const [width, setWidth] = React.useState(fallback);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
