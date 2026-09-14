// AttachPage.tsx — Attach, as a page of icons
// (specs/20260914-090029-edge-desktop-parity, T065; spec US4).
//
// The grid (`AttachGrid`) and the sheet (`AttachSheet`), wired to the
// daemon's attach verbs through the callbacks `App.tsx` already owns. The
// selection is local UI state — which tile is open is not a fact the daemon's
// mirror depends on. The attached tier on a tile comes from `status.attach`
// on the next poll, never from the click: the daemon confirms, the page
// reflects (spec US4 scenario 3).
import { useState, type JSX } from 'react';

import type { TierId } from '../../../daemon/harness/discover';
import type { ComponentStatus } from '../../../daemon/ipc/protocol';
import type { AttachHostView, AttachModeView } from '../attach-modes';
import { AttachGrid, type AttachSelection } from '../AttachGrid';
import { AttachSheet } from '../AttachSheet';

export interface AttachPageProps {
  views: AttachModeView[];
  hosts: AttachHostView[];
  attached?: Record<string, TierId | 'detached'>;
  icons: Record<string, string>;
  ready: boolean;
  /** The daemon is unreachable: the grid still shows what discovery last
   * said, and the sheet says attaching is not possible right now. */
  daemonAbsent: boolean;
  onAttach(harnessId: string, tier: TierId): Promise<void>;
  onAttachHost(hostId: string, channelId: string): Promise<void>;
  onDetachHost(hostId: string): Promise<void>;
  /** Self-install §3 (T090): the `components` read, for the CLI row. */
  components?: ComponentStatus[];
  onInstallCli?(harnessId: string): Promise<void>;
  /** Test seam: open with a tile already selected. */
  initialSelection?: AttachSelection;
}

export function AttachPage({ views, hosts, attached, icons, ready, daemonAbsent, onAttach, onAttachHost, onDetachHost, components, onInstallCli, initialSelection }: AttachPageProps): JSX.Element {
  const [selection, setSelection] = useState<AttachSelection | undefined>(initialSelection);
  const guard = <T extends unknown[]>(fn: (...args: T) => Promise<void>) =>
    async (...args: T): Promise<void> => {
      if (daemonAbsent) throw new Error('Landfall Edge is not running, so nothing can attach right now.');
      await fn(...args);
    };
  return (
    <div className="edge-attach-page" data-testid="attach-page">
      <AttachGrid views={views} hosts={hosts} attached={attached} icons={icons} ready={ready} onSelect={setSelection} />
      {selection ? (
        <AttachSheet
          selection={selection}
          views={views}
          hosts={hosts}
          attached={attached}
          onAttach={guard(onAttach)}
          onAttachHost={guard(onAttachHost)}
          onDetachHost={guard(onDetachHost)}
          onClose={() => setSelection(undefined)}
          cli={components?.find((c) => c.id === 'landfall-cli')}
          {...(onInstallCli ? { onInstallCli: guard(onInstallCli) } : {})}
        />
      ) : null}
    </div>
  );
}
