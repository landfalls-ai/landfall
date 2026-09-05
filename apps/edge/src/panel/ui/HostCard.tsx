// HostCard.tsx — the picker's row for a third-party HOST that spawns Edge
// (feature 20260905-104436-buzz-acp-integration, T039; spec FR-005, FR-006,
// FR-010). The copy and the state rules live in `attach-modes.ts`
// (`buildAttachHostView`); this file is the visual half, for
// `AttachModePicker.tsx`'s reason.
//
// The visual decisions, and why:
//
//   • THE PASTE VALUES ARE SHOWN THE MOMENT THE ATTACH IS ACCEPTED, EACH WITH
//     A COPY BUTTON. The owner is about to be looking at Buzz Desktop's form,
//     not at this panel, and a value they have to retype is a value they will
//     mistype. `mcpCommand` is shown as "(leave empty)" rather than omitted,
//     because an empty field on a form reads as "I forgot", and the reason it
//     is empty (Edge declares its own tools) is stated beside it.
//   • THE CHANNEL IS TYPED OR PICKED, NEVER GUESSED. `channels` is usually
//     empty (`buzz-host.ts` explains: the CLI needs an identity Edge does not
//     hold), so a text field is the primary control and the select is a
//     convenience when the list happens to exist.
//   • DETACH NAMES THE OWNER'S STEP. Edge cannot stop a process Buzz Desktop
//     supervises; pretending the agent is gone after a detach is the invisible
//     failure this panel exists to avoid.
//   • AN ATTACHMENT OUTLIVES THE HOST (PR #2185 review). When Buzz Desktop is
//     no longer detected but the mirror still holds an attachment, the state
//     and the Detach button stay; only the attach form needs the host. The
//     rule is `hostCardSections` in attach-modes.ts, so it is tested.
import { useState, type JSX } from 'react';

import { Card, Chip } from '@landfall/warroom-ui';

import { hostCardSections, type AttachHostView } from './attach-modes';

export interface HostCardProps {
  view: AttachHostView;
  onAttachHost(hostId: string, channelId: string): Promise<void>;
  onDetachHost(hostId: string): Promise<void>;
}

export function HostCard({ view, onAttachHost, onDetachHost }: HostCardProps): JSX.Element {
  const [channelId, setChannelId] = useState(view.channelId ?? '');
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState<string | undefined>();

  const run = async (action: () => Promise<void>): Promise<void> => {
    setPending(true);
    try {
      await action();
    } finally {
      // Not flipped optimistically: the state arrives back through `hosts`.
      setPending(false);
    }
  };

  const copy = async (label: string, value: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch {
      setCopied(undefined);
    }
  };

  const sections = hostCardSections(view);

  return (
    <Card>
      <header className="edge-attach__harness">
        <span className="edge-attach__name">{view.displayName}</span>
        {view.installed ? null : <Chip>not installed</Chip>}
        {view.state === 'verified' ? <Chip tone="success">attached: full</Chip> : null}
        {view.state === 'pending' ? <Chip tone="warning">waiting for approval</Chip> : null}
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
            <div className="edge-attach__host-channel">
              <label>
                Buzz channel id
                <input
                  type="text"
                  value={channelId}
                  placeholder="the channel's UUID from Buzz Desktop"
                  onChange={(event) => setChannelId(event.target.value)}
                />
              </label>
              {view.channels.length > 0 ? (
                <select value={channelId} onChange={(event) => setChannelId(event.target.value)}>
                  <option value="">pick a channel</option>
                  {view.channels.map((channel) => (
                    <option key={channel.id} value={channel.id}>
                      {channel.name}
                    </option>
                  ))}
                </select>
              ) : null}
              <button
                type="button"
                disabled={pending || channelId.trim() === ''}
                onClick={() => void run(() => onAttachHost(view.hostId, channelId.trim()))}
              >
                Attach through {view.displayName}
              </button>
            </div>
          ) : null}

          {sections.paste ? (
            <div className="edge-attach__paste">
              <p>In Buzz Desktop&apos;s create-agent form, set these and save:</p>
              <ul>
                {view.pasteLines.map((line) => (
                  <li key={line.label}>
                    <span className="edge-attach__paste-label">{line.label}</span>
                    <code>{line.value}</code>
                    <button type="button" onClick={() => void copy(line.label, line.value)}>
                      {copied === line.label ? 'copied' : 'copy'}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="edge-attach__paste-note">
                The MCP command stays empty because Landfall Edge declares its own tools on every session.
              </p>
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
    </Card>
  );
}
