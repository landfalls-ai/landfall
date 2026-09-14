// AttachSheet.tsx — the sheet a tile opens
// (specs/20260914-090029-edge-desktop-parity, T064; panel-navigation §5;
// spec US4, FR-017/FR-018).
//
// A `Modal` from the design system holding the CHOSEN harness's `HarnessCard`
// (every tier, tradeoffs inline, recommended marked not preselected,
// unavailable disabled with its reason, a declined attach showing its
// reason) or the host's `HostCard` (paste values, attach/detach). The
// explanations a person reads here — the Minimum tier's CLI copy, the
// owner's Buzz steps — are the sheet's whole purpose, so the body is marked
// `data-explains`: prose is allowed where somebody asked for it.
import type { JSX } from 'react';

import { Modal } from '@landfall/warroom-ui';

import type { TierId } from '../../daemon/harness/discover';
import type { ComponentStatus } from '../../daemon/ipc/protocol';
import type { AttachHostView, AttachModeView } from './attach-modes';
import { HarnessCard } from './AttachModePicker';
import { HostCard } from './HostCard';
import type { AttachSelection } from './AttachGrid';

export interface AttachSheetProps {
  selection: AttachSelection;
  views: AttachModeView[];
  hosts: AttachHostView[];
  attached?: Record<string, TierId | 'detached'>;
  onAttach(harnessId: string, tier: TierId): Promise<void>;
  onAttachHost(hostId: string, channelId: string): Promise<void>;
  onDetachHost(hostId: string): Promise<void>;
  onClose(): void;
  /** Self-install §3 (T090): the CLI's `components` row and the install. */
  cli?: ComponentStatus;
  onInstallCli?(harnessId: string): Promise<void>;
}

export function AttachSheet({ selection, views, hosts, attached, onAttach, onAttachHost, onDetachHost, onClose, cli, onInstallCli }: AttachSheetProps): JSX.Element | null {
  if (selection.kind === 'harness') {
    const view = views.find((v) => v.harnessId === selection.harnessId);
    if (!view) return null;
    return (
      <Modal title={view.displayName} onClose={onClose} width={640}>
        <div className="edge-attach-sheet" data-explains={`attach-${view.harnessId}`}>
          <HarnessCard
            view={view}
            attached={attached?.[view.harnessId]}
            onAttach={onAttach}
            {...(onInstallCli ? { cli, onInstallCli: () => onInstallCli(view.harnessId) } : {})}
          />
        </div>
      </Modal>
    );
  }
  const host = hosts.find((h) => h.hostId === selection.hostId);
  if (!host) return null;
  return (
    <Modal title={host.displayName} onClose={onClose} width={640}>
      <div className="edge-attach-sheet" data-explains={`attach-host-${host.hostId}`}>
        <HostCard view={host} onAttachHost={onAttachHost} onDetachHost={onDetachHost} />
      </div>
    </Modal>
  );
}
