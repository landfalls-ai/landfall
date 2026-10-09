// HostCard.tsx — the sheet's card for a third-party HOST that spawns Edge
// (feature 20260905-104436-buzz-acp-integration, T039; rewritten for one
// owner action by specs/20260914-090029-edge-desktop-parity, T097;
// contracts/buzz-one-action.md §2; spec US7). The copy and the state rules
// live in `attach-modes.ts` (`buildAttachHostView`, `hostCardSections`);
// this file is the visual half.
//
// The visual decisions, and why:
//
//   • ONE BUTTON, NO FORM. There is no channel to type and nothing to paste:
//     the daemon writes Edge's own import snapshot, reveals it in Finder and
//     brings Buzz to the front. The owner picks the channel in Buzz.
//   • WHILE BUZZ HAS THE FILE, ONE SENTENCE AND "SHOW FILE". The sentence is
//     the daemon's (`instruction`), the same one the ack carried, so a panel
//     reopened mid-flow says the same thing. "Show file" asks the daemon to
//     reveal the snapshot again — it is the same attach call, which is
//     idempotent while pending — for the person who closed Finder.
//   • DETACH NAMES THE OWNER'S STEP. Edge cannot stop a process Buzz Desktop
//     supervises; pretending the agent is gone after a detach is the invisible
//     failure this panel exists to avoid.
//   • AN ATTACHMENT OUTLIVES THE HOST (PR #2185 review). When Buzz Desktop is
//     no longer detected but the mirror still holds an attachment, the state
//     and the Detach button stay; only the attach button needs the host. The
//     rule is `hostCardSections` in attach-modes.ts, so it is tested.
import { useState, type JSX } from 'react';

import { Card, Chip } from '@landfall/warroom-ui';

import { hostCardSections, type AttachHostView } from './attach-modes';

export interface HostCardProps {
  view: AttachHostView;
  onAttachHost(hostId: string): Promise<void>;
  onDetachHost(hostId: string): Promise<void>;
}

export function HostCard({ view, onAttachHost, onDetachHost }: HostCardProps): JSX.Element {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const run = async (action: () => Promise<void>): Promise<void> => {
    setPending(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      // The daemon said no (Buzz not installed, its CLI did not run): the
      // reason is the whole answer, and it names where to get Buzz.
      setError(e instanceof Error ? e.message : 'The attach was declined.');
    } finally {
      // Not flipped optimistically: the state arrives back through `hosts`.
      setPending(false);
    }
  };

  const sections = hostCardSections(view);

  return (
    <Card>
      <header className="edge-attach__harness">
        <span className="edge-attach__name">{view.displayName}</span>
        {view.installed ? null : <Chip>not installed</Chip>}
        {view.state === 'verified' ? <Chip tone="success">attached: full</Chip> : null}
        {view.state === 'pending' ? <Chip tone="warning">waiting for Buzz</Chip> : null}
      </header>

      <p className="edge-attach__tier-summary">{view.summary}</p>
      <ul className="edge-attach__tradeoffs">
        {view.tradeoffs.map((tradeoff) => (
          <li key={tradeoff}>{tradeoff}</li>
        ))}
      </ul>

      {sections.unavailable ? <p className="edge-attach__unavailable">{view.unavailableReason}</p> : null}
      {sections.attachForm || sections.detach ? (
        <>
          <p className="edge-attach__state">{view.stateLabel}</p>

          {sections.attachForm ? (
            <div className="edge-attach__host-attach">
              <button type="button" disabled={pending} onClick={() => void run(() => onAttachHost(view.hostId))}>
                Attach through {view.displayName}
              </button>
              <p className="edge-attach__install-note">
                Landfall Edge prepares an import file and opens it in Finder and Buzz; you import it once.
              </p>
            </div>
          ) : null}

          {sections.instruction ? (
            <div className="edge-attach__host-instruction" role="status">
              <p>{view.instruction}</p>
              {view.snapshotPath ? (
                <p className="edge-attach__host-file">
                  <code>{view.snapshotPath}</code>{' '}
                  <button type="button" disabled={pending} onClick={() => void run(() => onAttachHost(view.hostId))}>
                    Show file
                  </button>
                </p>
              ) : null}
            </div>
          ) : null}

          {sections.detach ? (
            <div className="edge-attach__host-detach">
              <button type="button" disabled={pending} onClick={() => void run(() => onDetachHost(view.hostId))}>
                Detach
              </button>
              {view.ownerStep ? (
                <p className="edge-attach__owner-step">
                  Then the agent&apos;s owner archives it in Buzz: <code>{view.ownerStep}</code>
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
      {error ? (
        <p className="edge-attach__error" role="status">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
