// SecondBrainToolbar: the one toolbar row of the Company second brain
// (specs/20261018-ui-overhaul, T072, FR-030). It used to be three things: an
// eyebrow, an H1 and a description, then a toolbar that held 11 to 12 controls
// and wrapped. Now every view shares one row: the views as tabs, then the
// controls that belong to the view (a search and a Filter popover, or Find a page
// and Links on the wiki, or the status Filter on the improvements), then a
// "Use elsewhere" menu (Download for Obsidian, Connect) and, for an
// administrator on a view of thoughts, the one primary action, "Add context".
//
// The row answers to its OWN width, not the window's (the same page sits beside
// the web app's rail and inside the desktop app's panel):
//   wide      everything in one row.
//   compact   the search is an icon button that opens the field.
//   phone     the tabs scroll along their own row; under them the search icon, the
//             Filter and one menu that holds the actions.
// The window's width counts too, as the brief for this page words it: under 1024
// the search is an icon even where a collapsed rail leaves the row room for the
// field, and under 720 the row is the phone's. A width that has not been measured
// (a string render) reads as wide.
import React from 'react';
import { Button, IconButton, Menu, Popover, Tabs, useElementWidth, type MenuItemSpec } from '@landfall/warroom-ui';

export type ToolbarSize = 'wide' | 'compact' | 'phone';

/** Below this width of the row the search becomes an icon button. */
export const COMPACT_BELOW = 860;
/** Below this width the tabs get a row of their own and the actions share one menu. */
export const PHONE_BELOW = 672;

/** The window widths under which the row is compact and phone: the search is an icon under 1024, the row is the phone's under 720. */
export const VIEWPORT_COMPACT_BELOW = 1024;
export const VIEWPORT_PHONE_BELOW = 720;

/**
 * A row's size class from its measured width and the window's. Zero means "not
 * measured yet", and an absent window width means "not in a browser": wide.
 */
export function toolbarSize(width: number, viewport = Number.POSITIVE_INFINITY): ToolbarSize {
  if (viewport < VIEWPORT_PHONE_BELOW || (width > 0 && width < PHONE_BELOW)) return 'phone';
  if (viewport < VIEWPORT_COMPACT_BELOW || (width > 0 && width < COMPACT_BELOW)) return 'compact';
  return 'wide';
}

function subscribeViewport(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => undefined;
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/** The window's inner width; infinite where there is no window (a string render). */
function useViewportWidth(): number {
  return React.useSyncExternalStore(
    subscribeViewport,
    () => (typeof window === 'undefined' || typeof window.innerWidth !== 'number' ? Number.POSITIVE_INFINITY : window.innerWidth),
    () => Number.POSITIVE_INFINITY,
  );
}

const SizeContext = React.createContext<ToolbarSize>('wide');

/** The row's size, for a control placed inside it. */
export function useToolbarSize(): ToolbarSize {
  return React.useContext(SizeContext);
}

export interface ToolbarView {
  id: string;
  label: string;
  /** Where the view lives, so it can be opened in a new tab. */
  href: string;
}

export interface ToolbarPrimary {
  label: string;
  onClick: () => void;
}

export interface SecondBrainToolbarProps {
  views: readonly ToolbarView[];
  view: string;
  onView: (id: string) => void;
  /** What belongs to this view: a search, a Filter, Find a page. Placed before the actions. */
  controls?: React.ReactNode;
  /** The "Use elsewhere" menu. */
  elsewhere: MenuItemSpec[];
  /** An administrator's one primary action on a view of thoughts. */
  primary?: ToolbarPrimary;
  /** For tests and screenshots: a size class to use instead of the measured one. */
  size?: ToolbarSize;
}

function Caret(): React.ReactElement {
  return (
    <span className="sb-caret" aria-hidden="true">
      {'▾'}
    </span>
  );
}

export function SecondBrainToolbar({ views, view, onView, controls, elsewhere, primary, size: forced }: SecondBrainToolbarProps): React.ReactElement {
  const [ref, width] = useElementWidth<HTMLDivElement>(0);
  const viewport = useViewportWidth();
  const size = forced ?? toolbarSize(width, viewport);
  // On a phone the actions share one menu, the primary among them.
  const phoneItems: MenuItemSpec[] = primary ? [...elsewhere, { id: 'add-context', label: primary.label, onSelect: primary.onClick }] : elsewhere;
  return (
    <SizeContext.Provider value={size}>
      <div className={`sb-toolbar sb-toolbar--${size}`} ref={ref}>
        <Tabs
          variant="segmented"
          className="sb-views"
          aria-label="How to show the second brain"
          value={view}
          onChange={onView}
          items={views.map((v) => ({ id: v.id, label: v.label, href: v.href }))}
        />
        <div className="sb-tools">
          {controls}
          {size === 'phone' ? (
            <Menu label="More actions" items={phoneItems} triggerClassName="ds-menu-trigger sb-more" />
          ) : (
            <div className="sb-actions-end">
              <Menu label="Use elsewhere" triggerLabel="Use elsewhere" items={elsewhere} triggerClassName="ds-btn ds-btn--outline ds-btn--sm sb-elsewhere">
                Use elsewhere
                <Caret />
              </Menu>
              {primary && (
                <Button variant="primary" small onClick={primary.onClick}>
                  {primary.label}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </SizeContext.Provider>
  );
}

// ── The search ───────────────────────────────────────────────────────────────

function SearchGlyph(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" focusable="false">
      <circle cx="7" cy="7" r="4.6" />
      <path d="M10.6 10.6 14 14" />
    </svg>
  );
}

export interface ToolbarSearchProps {
  value: string;
  onChange: (value: string) => void;
  /** The field's accessible name. */
  label: string;
  placeholder?: string;
}

/**
 * The search field. In a row that is not wide it is an icon button that opens
 * the field; the field stays open while it holds text and closes on blur when
 * empty. Only one field is ever visible.
 */
export function ToolbarSearch({ value, onChange, label, placeholder = 'Search' }: ToolbarSearchProps): React.ReactElement {
  const size = useToolbarSize();
  const [open, setOpen] = React.useState(false);
  const collapsed = size !== 'wide' && !open && value === '';
  if (collapsed) {
    return (
      <IconButton label={label} className="sb-search-open" onClick={() => setOpen(true)}>
        <SearchGlyph />
      </IconButton>
    );
  }
  return (
    <input
      type="search"
      className="sb-search"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => setOpen(false)}
      // Opened by the icon: the person meant to type, so the field takes the focus.
      autoFocus={size !== 'wide' && open}
      aria-label={label}
    />
  );
}

// ── The filter ───────────────────────────────────────────────────────────────

export interface ToolbarFilterProps {
  /** How many filters are on; shown on the button. */
  active?: number;
  /** Replaces "Filter" on the button, for a filter that has one obvious state ("Filter: Done"). */
  buttonLabel?: string;
  label?: string;
  children: React.ReactNode;
}

/** A "Filter" button that opens a popover of chips. */
export function ToolbarFilter({ active = 0, buttonLabel = 'Filter', label = 'Filter', children }: ToolbarFilterProps): React.ReactElement {
  return (
    <Popover
      label={label}
      align="end"
      className="sb-filter-pop"
      trigger={
        <Button small>
          {buttonLabel}
          {active > 0 && <span className="sb-chip-count">{active}</span>}
        </Button>
      }
    >
      {children}
    </Popover>
  );
}
