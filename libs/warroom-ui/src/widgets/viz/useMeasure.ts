// useMeasure — feature 20260904-130050. The rendered width of a chart's box, so
// SVG marks are drawn in real pixels (2px strokes stay 2px; text never stretches)
// instead of a fixed viewBox with preserveAspectRatio="none". Server-side and in
// the static-markup tests there is no layout: the fallback width is used and
// nothing subscribes.
import React from 'react';

export function useMeasure<T extends HTMLElement>(fallback = 600): [React.RefObject<T>, number] {
  const ref = React.useRef<T>(null);
  const [width, setWidth] = React.useState(fallback);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = (): void => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
