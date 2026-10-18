// PageHeader — the one top bar for every in-shell page (2026-09-21 layout
// alignment). Before this, the dashboard, Your settings and Security each
// laid out their own bar (or none: Security used the centred auth column),
// with different padding, heights and title sizes. The bar is `.ds-page-header`
// from the design system so the war room's own header (`.wr-header`, which
// cannot use this component because its title is a live incident id with
// badges and controls) reads the same tokens and lands on the same metrics.
//
// v2 (specs/20261018-ui-overhaul, T028, contracts/ui-components.md): the header
// rule. One title system, one `h1`, and a fixed shape for actions: one primary,
// at most two secondary (the tuple type makes a third a type error), everything
// else in an overflow Menu. Under 720px the secondary actions join that menu.
// `actions` stays for one release as a pass-through so pages migrate one at a
// time.
import React from 'react';
import { Button, LinkButton, Menu, type MenuItemSpec } from '@landfall/warroom-ui';
import { orgHost } from '../../host';
import './layout.css';

export interface ActionSpec {
  label: string;
  onClick?: () => void;
  /** Renders a link-styled button. Ignored while `disabled`. */
  href?: string;
  disabled?: boolean;
  testId?: string;
}

interface PageHeaderProps {
  /** Where you are. Rendered as the page's only `h1`. */
  title: React.ReactNode;
  /** Help beside the title, typically an InfoTip. Sits right after the `h1`. */
  info?: React.ReactNode;
  /** Optional one-line context beside the title (who / which org / role). */
  meta?: React.ReactNode;
  metaTestId?: string;
  /** The one filled action. Pinned to the right end of the bar. */
  primary?: ActionSpec;
  /** At most two visible secondary actions; under 720px they move into the overflow menu. */
  secondary?: [ActionSpec?, ActionSpec?];
  /** Everything else, in a "More actions" menu. */
  overflow?: MenuItemSpec[];
  /** Pass-through for pages not yet migrated to `primary`/`secondary`. Rendered before them. */
  actions?: React.ReactNode;
}

// `BREAKPOINTS.phone` (720) in @landfall/warroom-ui's ds/breakpoints.ts: a phone is a viewport
// below 720px, and exactly 720px is still a rail. The edge is written 719.98px, as shell.css,
// warroom.css and overlays.css write it, so the header and the shell never disagree.
const PHONE_QUERY = '(max-width: 719.98px)';

function hasMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function';
}

function subscribePhone(onChange: () => void): () => void {
  if (!hasMatchMedia()) return () => undefined;
  const mql = window.matchMedia(PHONE_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

function phoneSnapshot(): boolean {
  return hasMatchMedia() && window.matchMedia(PHONE_QUERY).matches;
}

/** Phone-width viewport. String rendering and a missing `matchMedia` read as "not a phone". */
function usePhone(): boolean {
  return React.useSyncExternalStore(subscribePhone, phoneSnapshot, () => false);
}

function isExternal(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}

function specToMenuItem(spec: ActionSpec, id: string): MenuItemSpec {
  return {
    id,
    label: spec.label,
    disabled: spec.disabled,
    onSelect: () => {
      if (spec.onClick) spec.onClick();
      else if (spec.href) {
        if (isExternal(spec.href)) orgHost().openExternal(spec.href);
        else orgHost().navigate(spec.href);
      }
    },
  };
}

/**
 * The entries of the "More actions" menu. On a phone the secondary actions come
 * first, set apart from the overflow entries by a separator. Pure, so the
 * phone arrangement is testable without a browser.
 */
export function pageHeaderMenuItems(
  secondary: ReadonlyArray<ActionSpec | undefined>,
  overflow: ReadonlyArray<MenuItemSpec>,
  phone: boolean,
): MenuItemSpec[] {
  const moved = phone
    ? secondary.flatMap((spec, i) => (spec ? [specToMenuItem(spec, `secondary-${i}`)] : []))
    : [];
  if (moved.length === 0) return [...overflow];
  const rest = overflow.map((item, i) => (i === 0 ? { ...item, separatorBefore: true } : item));
  return [...moved, ...rest];
}

function ActionButton({ spec, variant }: { spec: ActionSpec; variant: 'primary' | 'outline' }): React.ReactElement {
  if (spec.href && !spec.disabled) {
    return (
      <LinkButton
        variant={variant}
        small
        href={spec.href}
        onClick={spec.onClick ? () => spec.onClick?.() : undefined}
        data-testid={spec.testId}
      >
        {spec.label}
      </LinkButton>
    );
  }
  return (
    <Button variant={variant} small disabled={spec.disabled} onClick={spec.onClick} data-testid={spec.testId}>
      {spec.label}
    </Button>
  );
}

export function PageHeader({
  title,
  info,
  meta,
  metaTestId,
  primary,
  secondary,
  overflow,
  actions,
}: PageHeaderProps): React.ReactElement {
  const phone = usePhone();
  const secondaries = (secondary ?? []).filter((s): s is ActionSpec => Boolean(s));
  const menuItems = pageHeaderMenuItems(secondary ?? [], overflow ?? [], phone);
  const showSecondary = !phone && secondaries.length > 0;
  const hasActions = Boolean(actions) || showSecondary || menuItems.length > 0 || Boolean(primary);
  return (
    <header className="ds-page-header">
      <h1 className="ds-page-title">{title}</h1>
      {info !== undefined && info !== null && <span className="ph-info">{info}</span>}
      {meta !== undefined && meta !== null && (
        <p className="ds-page-meta" data-testid={metaTestId}>
          {meta}
        </p>
      )}
      {hasActions && (
        <div className="ds-page-actions">
          {actions}
          {showSecondary &&
            secondaries.map((spec, i) => <ActionButton key={`${spec.label}-${i}`} spec={spec} variant="outline" />)}
          {menuItems.length > 0 && (
            <Menu label="More actions" items={menuItems} triggerClassName="ds-menu-trigger ph-more" />
          )}
          {primary && <ActionButton spec={primary} variant="primary" />}
        </div>
      )}
    </header>
  );
}
