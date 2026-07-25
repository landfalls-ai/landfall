// The chat composer: pill input, circular send, and dashed "try:" hint chips.
// Messages are appended to the incident timeline as chat.message events.
import React, { useState } from 'react';
import { Chip } from '../../ds';
import { useWarroomStore } from './state/warroomStore';

const HINTS = ['what changed in the last hour?', 'summarize the impact so far'];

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
          placeholder="Ask the agent, or reshape the canvas…"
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
    </div>
  );
}
