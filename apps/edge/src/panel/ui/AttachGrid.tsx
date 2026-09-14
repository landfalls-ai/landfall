// AttachGrid.tsx — the Attach page's tile grid
// (specs/20260914-090029-edge-desktop-parity, T063; panel-navigation §5;
// spec US4, FR-017).
//
// One tile per harness discovery found on this machine's registry, one per
// attach host (Buzz Desktop). A tile carries exactly four things: the icon,
// the name, found / not found, and the attached tier when there is one.
// Nothing else — no summary, no tradeoffs, no config path. Those belong to
// the sheet the tile opens (`AttachSheet.tsx`), where the CHOSEN harness's
// every tier is laid out with its costs inline (`AttachModePicker.tsx`'s
// header records the half-reversal).
//
// A harness that is not on this machine keeps its tile (Rule 3: show every
// option, never hide it), just quieter, and the sheet still opens for it —
// "not installed" with the tiers disabled is more useful than absence.
import type { JSX } from 'react';

import { Chip } from '@landfall/warroom-ui';

import type { TierId } from '../../daemon/harness/discover';
import type { AttachHostView, AttachModeView } from './attach-modes';
import { HarnessIcon } from './FirstRun';

export type AttachSelection = { kind: 'harness'; harnessId: string } | { kind: 'host'; hostId: string };

export interface AttachGridProps {
  views: AttachModeView[];
  hosts: AttachHostView[];
  attached?: Record<string, TierId | 'detached'>;
  icons: Record<string, string>;
  /** Discovery has answered at least once; before that, the grid is a
   * skeleton rather than "nothing found" (`FirstRun.tsx`'s own reasoning). */
  ready: boolean;
  onSelect(selection: AttachSelection): void;
}

const TIER_LABEL: Record<TierId, string> = { full: 'Full', default: 'Default', minimum: 'Minimum' };

export function AttachGrid({ views, hosts, attached, icons, ready, onSelect }: AttachGridProps): JSX.Element {
  if (!ready) {
    return (
      <div className="edge-attach-grid" role="status" aria-label="Looking for coding harnesses">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="edge-attach-grid__tile edge-attach-grid__tile--skeleton" aria-hidden="true" />
        ))}
      </div>
    );
  }
  return (
    <div className="edge-attach-grid">
      {views.map((view) => {
        const tier = attached?.[view.harnessId];
        return (
          <button
            key={view.harnessId}
            type="button"
            className="edge-attach-grid__tile"
            data-kind="harness"
            data-id={view.harnessId}
            data-found={view.installed}
            onClick={() => onSelect({ kind: 'harness', harnessId: view.harnessId })}
          >
            <HarnessIcon harnessId={view.harnessId} displayName={view.displayName} iconUrl={icons[view.harnessId]} />
            <span className="edge-attach-grid__name">{view.displayName}</span>
            <span className="edge-attach-grid__chips">
              {/* T090: a third-party tile says where it comes from (the link
                  itself is in the sheet; a tile is one button). */}
              {view.installed ? (
                <Chip tone="neutral">Found</Chip>
              ) : view.obtainFrom ? (
                <Chip>Not installed — get it from {view.obtainFrom.vendor}</Chip>
              ) : (
                <Chip>Not found</Chip>
              )}
              {tier && tier !== 'detached' ? <Chip tone="success">{TIER_LABEL[tier]}</Chip> : null}
            </span>
          </button>
        );
      })}
      {hosts.map((host) => (
        <button
          key={host.hostId}
          type="button"
          className="edge-attach-grid__tile"
          data-kind="host"
          data-id={host.hostId}
          data-found={host.installed}
          onClick={() => onSelect({ kind: 'host', hostId: host.hostId })}
        >
          <HarnessIcon harnessId={host.hostId} displayName={host.displayName} iconUrl={icons[host.hostId]} />
          <span className="edge-attach-grid__name">{host.displayName}</span>
          <span className="edge-attach-grid__chips">
            {host.installed ? <Chip tone="neutral">Found</Chip> : <Chip>Not found</Chip>}
            {host.state === 'verified' ? <Chip tone="success">Attached</Chip> : host.state === 'pending' ? <Chip tone="warning">Waiting</Chip> : null}
          </span>
        </button>
      ))}
    </div>
  );
}
