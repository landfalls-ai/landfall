// ProviderDetailHost: specs/20261018-ui-overhaul (T056, FR-005, research R6).
// Where a provider's detail lives. Wide enough (the Integrations area at least
// 1100px, measured on the area itself because the rail and the viewer's window
// both change it) it docks to the right of the catalog at 420px. Narrower it is
// a Drawer that opens on a card click, closes with Esc or its close button and
// hands focus back to the card; under 720px the Drawer is a full-screen sheet.
// Nothing is open on load unless a link asked for one.
//
// The host owns only the chrome: the "Use in investigations" row and the close
// control. Each provider's own pane (generic form, AWS, GitHub, Buzz, clusters,
// Vendor Status Watch) renders inside, exactly as before.
import React from 'react';
import { Drawer, IconButton } from '@landfall/warroom-ui';
import type { Provider } from '../../api';

/**
 * Width of the Integrations area from which the detail docks instead of opening
 * a drawer. The area is the window minus the rail and the page padding (about
 * 244px with the rail expanded), so 1100 is what the dock needs (420px, the gap
 * and a catalog of three cards a row) and docks a 1366px and a 1440px window.
 */
export const DOCK_MIN_WIDTH = 1100;

/** Width assumed in string rendering, where there is no window to ask (docked). */
export const DOCK_FALLBACK_WIDTH = 1280;

/** The Integrations area is the window less the expanded rail and the page padding. */
export const RAIL_AND_PADDING = 244;

/**
 * Width to assume until the area has been measured (the measurement arrives after the first paint).
 * The window's, less the rail and padding: a phone starts narrow, so a warm cache with a provider
 * already named in the address does not paint the dock for a frame and then swap it for the sheet,
 * and a wide window starts docked. With no window (string rendering) it is the docked fallback.
 */
export function initialAreaWidth(): number {
  const inner = typeof window === 'undefined' ? 0 : window.innerWidth;
  return inner > 0 ? Math.max(1, inner - RAIL_AND_PADDING) : DOCK_FALLBACK_WIDTH;
}

/** Docked from `DOCK_MIN_WIDTH`. 0 means "not laid out" (a hidden ancestor), which is not narrow. */
export function isDocked(areaWidth: number): boolean {
  return areaWidth === 0 || areaWidth >= DOCK_MIN_WIDTH;
}

export interface ProviderDetailHostProps {
  provider: Provider;
  docked: boolean;
  onClose: () => void;
  /** The "Use in investigations" row, when the provider has a marketplace listing. */
  use?: React.ReactNode;
  /** A person chose this card (not a link that opened it): move focus into the dock. */
  focusOnOpen?: boolean;
  children: React.ReactNode;
}

export function ProviderDetailHost({
  provider,
  docked,
  onClose,
  use,
  focusOnOpen = false,
  children,
}: ProviderDetailHostProps): React.ReactElement {
  const dockRef = React.useRef<HTMLElement>(null);
  // A newly chosen card moves focus into the dock, so a keyboard user does not
  // have to tab past the rest of the catalog. A deep link does not ask for it.
  React.useEffect(() => {
    if (docked && focusOnOpen) dockRef.current?.focus({ preventScroll: true });
  }, [docked, focusOnOpen, provider.id]);

  if (!docked) {
    return (
      <Drawer
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title={`${provider.name} settings`}
        size="md"
      >
        <div className="integ-in-drawer">
          {use}
          {children}
        </div>
      </Drawer>
    );
  }

  return (
    <section
      ref={dockRef}
      tabIndex={-1}
      className="integ-dock"
      aria-label={`${provider.name} settings`}
      data-testid="integ-dock"
    >
      <div className="integ-dock-bar">
        <div className="integ-dock-use">{use}</div>
        <IconButton label="Close" onClick={onClose}>
          {'×'}
        </IconButton>
      </div>
      {children}
    </section>
  );
}
