// Tabs, specs/20261018-ui-overhaul (T022, contracts/ui-components.md). One
// tab strip for the whole app, replacing the `.od-tabs`, `.wr-subtabs` and
// `.sb-view` copies.
//
// Two modes, picked by the items:
//   - every item has an `href`: a `<nav aria-label>` of links, the active one
//     `aria-current="page"` (URL-driven Settings and Integrations). With an
//     `onChange` the caller owns the URL and a plain left click only tells it
//     (a modified click opens the new tab and tells nobody).
//     Without one the click goes through the host's client-side navigation
//     (`handleLinkClick`), never a page load: a reload would drop the war-room
//     socket and the query cache.
//   - otherwise: `role="tablist"` of `role="tab"` buttons with
//     `aria-selected`, a roving tabindex (the active tab is the one tab stop)
//     and ArrowLeft/ArrowRight/Home/End, which move focus and select. The key
//     logic is the pure `nextTabIndex`, tested without a DOM.
//
// Overflow: `scroll` (default) scrolls the row sideways with an edge fade and
// keeps the active tab in view; `more` renders the tabs that fit and moves the
// rest into a Menu. In string rendering (no DOM, width 0) every tab shows. In a
// browser `more` hides the row until it has measured, so the first paint is the
// final one. The More button is a sibling of the `role="tablist"` element, not
// a child (a tablist holds only tabs), so the arrow keys move between tabs and
// Tab reaches More.
import React from 'react';
import { handleLinkClick, navigateTo } from '../navigation';
import { Menu, type MenuItemSpec } from './Menu';
import { useElementWidth } from './useElementWidth';

/** Room the trailing More button needs, in px, when `more` mode counts what fits. */
const MORE_WIDTH = 84;

export interface TabItem {
  id: string;
  label: React.ReactNode;
  /** A count or short status shown as a small pill after the label. */
  badge?: number | string;
  /** Present on every item to render link mode. */
  href?: string;
}

export interface TabsProps {
  items: TabItem[];
  /** The `id` of the active item. */
  value: string;
  /** Called with the chosen item's id. Required in tab mode. */
  onChange?: (id: string) => void;
  variant?: 'line' | 'segmented';
  overflow?: 'scroll' | 'more';
  'aria-label': string;
  /** Tab mode: when set, tabs get `id` and `aria-controls` from `tabId` and `tabPanelId`. */
  idPrefix?: string;
  className?: string;
}

/** The id of a tab button, so a tabpanel can point `aria-labelledby` at it. */
export function tabId(prefix: string, id: string): string {
  return `${prefix}-tab-${id}`;
}

/** The id a tabpanel should carry for a tab. */
export function tabPanelId(prefix: string, id: string): string {
  return `${prefix}-panel-${id}`;
}

/**
 * Which tab receives focus after `key` with focus on `current`: arrows wrap,
 * Home and End jump. `null` when the key is not a tab key or there are no tabs.
 */
export function nextTabIndex(current: number, key: string, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight':
      return (current + 1 + count) % count;
    case 'ArrowLeft':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** A plain left click: the browser's own new-tab and download gestures stay the browser's. */
export function isPlainLeftClick(e: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/**
 * What a click on a link-mode tab does. With `onChange` the caller owns the URL:
 * it is told, and a plain left click is kept from loading the page. A modified
 * click (ctrl, cmd, shift, alt, middle) is the browser's new-tab gesture: this
 * page stays on its own tab and the caller is not told. Without `onChange`,
 * the host's client-side navigation takes it (`hostClick`, `handleLinkClick` by
 * default), which leaves a modified click, a new-tab click and an external URL to
 * the browser.
 */
export function linkTabClick(
  e: React.MouseEvent<HTMLAnchorElement>,
  item: Pick<TabItem, 'id' | 'href'>,
  onChange: ((id: string) => void) | undefined,
  hostClick: (
    e: React.MouseEvent<HTMLAnchorElement>,
    href: string | undefined,
  ) => void = handleLinkClick,
): void {
  if (onChange) {
    if (isPlainLeftClick(e)) {
      onChange(item.id);
      e.preventDefault();
    }
    return;
  }
  hostClick(e, item.href);
}

/**
 * How many tabs fit in `available` px beside a trailing More button of
 * `moreWidth` px. All of them fit when their total is within `available` (no
 * More button then). Always at least one.
 */
export function fitCount(widths: readonly number[], available: number, moreWidth: number): number {
  const total = widths.reduce((a, b) => a + b, 0);
  if (total <= available) return widths.length;
  let used = moreWidth;
  let n = 0;
  for (const w of widths) {
    if (used + w > available) break;
    used += w;
    n += 1;
  }
  return Math.max(1, n);
}

/**
 * Splits the ids into the first `n` that stay in the strip and the rest for
 * the More menu. The active tab never hides: when it would overflow it takes
 * the last visible slot and the tab it displaces moves to the menu.
 */
export function splitTabs(
  ids: readonly string[],
  activeId: string,
  n: number,
): { visible: string[]; overflow: string[] } {
  if (n >= ids.length) return { visible: [...ids], overflow: [] };
  const visible = ids.slice(0, n);
  const rest = ids.slice(n);
  if (rest.includes(activeId) && visible.length > 0) {
    const displaced = visible[visible.length - 1];
    visible[visible.length - 1] = activeId;
    return { visible, overflow: [displaced, ...rest.filter((id) => id !== activeId)] };
  }
  return { visible, overflow: rest };
}

function hasBadge(badge: TabItem['badge']): boolean {
  return badge !== undefined && badge !== null && badge !== '';
}

function TabContent({ item }: { item: TabItem }): React.ReactElement {
  return (
    <>
      <span
        className="ds-tab-label"
        data-text={typeof item.label === 'string' ? item.label : undefined}
      >
        {item.label}
      </span>
      {hasBadge(item.badge) && <span className="ds-tab-badge">{item.badge}</span>}
    </>
  );
}

export function Tabs({
  items,
  value,
  onChange,
  variant = 'line',
  overflow = 'scroll',
  'aria-label': ariaLabel,
  idPrefix,
  className,
}: TabsProps): React.ReactElement {
  const linkMode = items.length > 0 && items.every((i) => Boolean(i.href));
  const activeId = items.some((i) => i.id === value) ? value : undefined;

  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>(0);
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const measureRef = React.useRef<HTMLDivElement>(null);
  const [fade, setFade] = React.useState<{ start: boolean; end: boolean }>({
    start: false,
    end: false,
  });
  const [widths, setWidths] = React.useState<number[]>([]);
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  // `more` mode knows what fits only after two effects have run, so until then
  // the row is hidden (it keeps its space): the first visible paint is the final
  // one, not every tab overflowing and then collapsing. Once measured it stays
  // visible, so a change of tabs does not blink. Without a ResizeObserver
  // (string rendering, node jest) nothing is ever measured, so nothing is hidden.
  const measured = containerWidth > 0 && widths.length === items.length;
  const [settled, setSettled] = React.useState(false);
  React.useEffect(() => {
    if (measured) setSettled(true);
  }, [measured]);
  const measuring =
    overflow === 'more' && typeof ResizeObserver !== 'undefined' && !measured && !settled;

  // Scroll mode: edge fades follow the scroll position, and the active tab
  // scrolls itself into view when it changes.
  React.useEffect(() => {
    if (overflow !== 'scroll') return;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const update = (): void => {
      const start = scroller.scrollLeft > 1;
      const end = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1;
      setFade((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(update);
      ro.observe(scroller);
    }
    return () => {
      scroller.removeEventListener('scroll', update);
      ro?.disconnect();
    };
  }, [overflow, items.length]);

  React.useEffect(() => {
    if (overflow !== 'scroll') return;
    const scroller = scrollerRef.current;
    if (!scroller || typeof scroller.getBoundingClientRect !== 'function') return;
    const active = scroller.querySelector<HTMLElement>(
      '[aria-selected="true"], [aria-current="page"]',
    );
    if (!active) return;
    const s = scroller.getBoundingClientRect();
    const a = active.getBoundingClientRect();
    const pad = 24; // clear of the edge fade
    let left = scroller.scrollLeft;
    if (a.left < s.left + pad) left -= s.left + pad - a.left;
    else if (a.right > s.right - pad) left += a.right - (s.right - pad);
    if (left === scroller.scrollLeft) return;
    const reduce =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof scroller.scrollTo === 'function')
      scroller.scrollTo({ left, behavior: reduce ? 'auto' : 'smooth' });
    else scroller.scrollLeft = left;
  }, [overflow, value]);

  // More mode: measure each tab once in a hidden copy of the row.
  const widthKey = items
    .map((i) => `${i.id}:${typeof i.label === 'string' ? i.label : ''}:${i.badge ?? ''}`)
    .join('|');
  React.useEffect(() => {
    if (overflow !== 'more' || !mounted) return;
    const probe = measureRef.current;
    if (!probe) return;
    const gap =
      typeof getComputedStyle === 'function'
        ? parseFloat(getComputedStyle(probe).columnGap) || 0
        : 0;
    const next = Array.from(probe.querySelectorAll<HTMLElement>('[data-measure-tab]')).map((el) =>
      Math.ceil(el.getBoundingClientRect().width + gap),
    );
    setWidths((prev) =>
      prev.length === next.length && prev.every((w, i) => w === next[i]) ? prev : next,
    );
  }, [overflow, widthKey, variant, mounted]);

  let shown = items;
  let hidden: TabItem[] = [];
  if (
    overflow === 'more' &&
    containerWidth > 0 &&
    widths.length === items.length &&
    items.length > 1
  ) {
    const n = fitCount(widths, containerWidth, MORE_WIDTH);
    const { visible, overflow: rest } = splitTabs(
      items.map((i) => i.id),
      value,
      n,
    );
    const byId = new Map(items.map((i) => [i.id, i]));
    shown = visible.map((id) => byId.get(id) as TabItem);
    hidden = rest.map((id) => byId.get(id) as TabItem);
  }

  const classes = ['ds-tabs', `ds-tabs--${variant}`, `ds-tabs--${overflow}`];
  if (className) classes.push(className);

  const select = (item: TabItem): void => {
    onChange?.(item.id);
  };

  const moreItems: MenuItemSpec[] = hidden.map((item) => ({
    id: item.id,
    label: (
      <span className="ds-tab-menu-label">
        {item.label}
        {hasBadge(item.badge) && <span className="ds-tab-badge">{item.badge}</span>}
      </span>
    ),
    onSelect: () => {
      if (onChange) onChange(item.id);
      else if (item.href) navigateTo(item.href);
    },
  }));
  const moreHoldsActive = hidden.some((i) => i.id === value);

  const moreMenu =
    hidden.length > 0 ? (
      <Menu
        label="More tabs"
        triggerLabel="More"
        items={moreItems}
        triggerClassName={`ds-tab ds-tab--more${moreHoldsActive ? ' ds-tab--active' : ''}`}
      >
        More
        <span aria-hidden="true" className="ds-tab-caret">
          {'▾'}
        </span>
      </Menu>
    ) : null;

  // The hidden copy `more` mode measures. Rendered only in that mode, and only
  // once mounted, so a string render holds each label once.
  const probe =
    overflow === 'more' && mounted ? (
      <div ref={measureRef} className="ds-tabs-probe" aria-hidden="true">
        {items.map((item) => (
          <span key={item.id} className="ds-tab" data-measure-tab>
            <TabContent item={item} />
          </span>
        ))}
      </div>
    ) : null;

  if (linkMode) {
    return (
      <div
        className={classes.join(' ')}
        ref={containerRef}
        data-fade-start={fade.start || undefined}
        data-fade-end={fade.end || undefined}
        data-measuring={measuring || undefined}
      >
        <nav aria-label={ariaLabel} className="ds-tabs-scroller" ref={scrollerRef}>
          <div className="ds-tabs-list" ref={listRef}>
            {shown.map((item) => {
              const active = item.id === value;
              return (
                <a
                  key={item.id}
                  href={item.href}
                  className={`ds-tab${active ? ' ds-tab--active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={(e) => linkTabClick(e, item, onChange)}
                >
                  <TabContent item={item} />
                </a>
              );
            })}
            {moreMenu}
          </div>
        </nav>
        {probe}
      </div>
    );
  }

  const stopIndex = (() => {
    const i = shown.findIndex((t) => t.id === activeId);
    return i >= 0 ? i : 0;
  })();

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const n = nextTabIndex(index, e.key, shown.length);
    if (n === null) return;
    e.preventDefault();
    const target = shown[n];
    listRef.current?.querySelector<HTMLElement>(`[data-tab-index="${n}"]`)?.focus();
    if (target) select(target);
  };

  return (
    <div
      className={classes.join(' ')}
      ref={containerRef}
      data-fade-start={fade.start || undefined}
      data-fade-end={fade.end || undefined}
      data-measuring={measuring || undefined}
    >
      <div className="ds-tabs-scroller" ref={scrollerRef}>
        <div className="ds-tabs-list" ref={listRef}>
          <div className="ds-tablist" role="tablist" aria-label={ariaLabel}>
            {shown.map((item, i) => {
              const active = item.id === activeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  id={idPrefix ? tabId(idPrefix, item.id) : undefined}
                  aria-controls={idPrefix ? tabPanelId(idPrefix, item.id) : undefined}
                  aria-selected={active}
                  tabIndex={i === stopIndex ? 0 : -1}
                  data-tab-index={i}
                  className={`ds-tab${active ? ' ds-tab--active' : ''}`}
                  onClick={() => select(item)}
                  onKeyDown={(e) => onKeyDown(e, i)}
                >
                  <TabContent item={item} />
                </button>
              );
            })}
          </div>
          {moreMenu}
        </div>
      </div>
      {probe}
    </div>
  );
}
