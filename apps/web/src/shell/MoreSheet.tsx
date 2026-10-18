// The phone bar's "More" sheet. specs/20261018-ui-overhaul (T031, review section 2).
//
// The bottom bar shows Home, Incidents, On-call and More, because eight destinations
// plus the account cannot fit in 390 px (they measured 440 px, with overlapping labels
// and "Your settings" unreachable). More opens this sheet: the other destinations as
// full-width rows, then the account items. Built on `Drawer`, which is a full-screen
// sheet under 720 px, with a focus trap and Esc.
import React from 'react';
import { Drawer, type MenuItemSpec } from '@landfall/warroom-ui';
import { handleLinkClick } from '../app/navigate';
import type { RailDestinationId, RailDestination } from './railNav';

interface MoreSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The destinations the bar does not show. */
  destinations: RailDestination[];
  /** The destination open now, so its row can say so. */
  active: RailDestinationId | 'me' | null;
  /** Your settings, theme, switch organization and sign out, from `accountMenuItems`. */
  account: MenuItemSpec[];
}

export function MoreSheet({ open, onOpenChange, destinations, active, account }: MoreSheetProps): React.ReactElement {
  const close = (): void => onOpenChange(false);
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="More" size="sm">
      <nav className="rail-sheet" aria-label="More destinations">
        {destinations.map((d) => (
          <a
            key={d.id}
            className={`rail-sheet-item${active === d.id ? ' rail-sheet-item--active' : ''}`}
            href={d.href}
            aria-current={active === d.id ? 'page' : undefined}
            onClick={(e) => {
              handleLinkClick(e, d.href);
              close();
            }}
          >
            <span className="rail-mark">{d.icon}</span>
            <span className="rail-sheet-label">{d.label}</span>
          </a>
        ))}
      </nav>
      <div className="rail-sheet rail-sheet--account" role="group" aria-label="Account">
        {account.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`rail-sheet-item${item.id === 'settings' && active === 'me' ? ' rail-sheet-item--active' : ''}${item.separatorBefore ? ' rail-sheet-item--sep' : ''}`}
            aria-current={item.id === 'settings' && active === 'me' ? 'page' : undefined}
            onClick={() => {
              close();
              item.onSelect();
            }}
          >
            <span className="rail-sheet-label">{item.label}</span>
          </button>
        ))}
      </div>
    </Drawer>
  );
}
