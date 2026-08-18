// The chat composer: pill input, circular send, and dashed "try:" hint chips.
// Messages are appended to the incident timeline as chat.message events.
//
// Feature 20260818-202035 (US2, T014, FR-005): a persistent, always-visible
// guidance line explaining how to address Beacon directly (this feature
// narrowed the real-agent-turn gate to an explicit address — see
// reaction-policy.ts's isDirectedAddress — so a bare question no longer
// reaches it on its own), and distinguishing it from Org Memory, a different,
// non-chat surface Beacon cites from during an investigation — never a
// second chat participant addressed the same way in this room. Named "Org
// Memory" here, not the "Grandbo" branding — confirmed by grep that name
// does not exist anywhere else on this branch (its rebrand epic,
// specs/20260818-180433-grandbo-context-lake-explorer, has not merged to dev
// yet); referencing it here first would name UI that doesn't exist in the
// shipped product. That epic's own scope is the right place to update this
// copy once it lands. Persistent rather than first-run-only (both are valid
// per the spec) so it stays discoverable for anyone who missed a first-run tip.
import React, { useState } from 'react';
import { Chip } from '../../ds';
import { useWarroomStore } from './state/warroomStore';

const HINTS = ['Beacon, what changed in the last hour?', 'Beacon, summarize the impact so far'];

interface ComposerProps {
  onSend: (text: string) => void;
  sending: boolean;
}

export function Composer({ onSend, sending }: ComposerProps): React.ReactElement {
  const [draft, setDraft] = useState('');
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);

  const submit = (): void => {
    const text = draft.trim();
    if (!text || sending) return;
    onSend(text);
    setDraft('');
  };

  return (
    <div className="wr-composer">
      <div className="wr-composer-row">
        <input
          className="wr-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          placeholder="Address Beacon directly (e.g. “Beacon, check…”), or reshape the canvas…"
        />
        <button
          type="button"
          className="wr-send"
          onClick={submit}
          disabled={sending || !draft.trim()}
          title="Send"
        >
          ↑
        </button>
        <button
          type="button"
          className="wr-collapse-btn"
          onClick={toggleRoom}
          title="Collapse the chat panel"
          aria-label="Collapse the chat panel"
        >
          ›
        </button>
      </div>
      <div className="wr-hints">
        {HINTS.map((h) => (
          <Chip key={h} dashed onClick={() => setDraft(h)}>
            try: "{h}"
          </Chip>
        ))}
      </div>
      <div className="wr-composer-guidance">
        Start a message with <b>Beacon</b> (or <code>@agent</code>) to ask it something directly. Looking for
        past incidents or team knowledge instead? Check <b>Org Memory</b> — not this chat.
      </div>
    </div>
  );
}
