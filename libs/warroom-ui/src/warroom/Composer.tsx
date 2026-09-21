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
import React, { useEffect, useRef, useState } from 'react';
import { Chip } from '../ds';
import { useWarroomStore } from './state/warroomStore';

// Design revision 2026-09-03: one hint, not a row of chips plus a paragraph.
// The guidance FR-005 asks for (address Beacon by name; Org Memory is a
// different surface) is the same line, kept short.
const HINT = 'What changed in the last hour?';

interface ComposerProps {
  onSend: (text: string) => void;
  sending: boolean;
}

export function Composer({ onSend, sending }: ComposerProps): React.ReactElement {
  const [draft, setDraft] = useState('');
  const toggleRoom = useWarroomStore((s) => s.toggleRoom);
  // Feature 20260921-092354 (FR-022): a widget's "Ask Beacon about this widget"
  // places a reference here without sending. Consumed on MOUNT as well as on
  // change: when the chat was collapsed this component did not exist, so the
  // request may predate it (design review finding 10).
  const prefill = useWarroomStore((s) => s.composerPrefill);
  const consumedNonce = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!prefill || prefill.nonce === consumedNonce.current) return;
    consumedNonce.current = prefill.nonce;
    setDraft(prefill.text);
    const el = inputRef.current;
    if (el) {
      el.focus();
      const end = prefill.text.length;
      try {
        el.setSelectionRange(end, end);
      } catch {
        /* not every input type supports a selection range */
      }
    }
  }, [prefill]);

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
          ref={inputRef}
          className="wr-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          placeholder="Ask Beacon anything, tell the room, or reshape the canvas…"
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
      <div className="wr-composer-guidance">
        <Chip dashed onClick={() => setDraft(HINT)}>
          try: "{HINT}"
        </Chip>
        <span>
          <b>Beacon</b> answers every message here · past incidents live in <b>Org Memory</b>, not here.
        </span>
      </div>
    </div>
  );
}
