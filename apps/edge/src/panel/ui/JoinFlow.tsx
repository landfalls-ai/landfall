// JoinFlow.tsx — paste a `/j/<code>` link and join (Landfall Edge T054).
//
// ⚠️ NO NEW CREDENTIAL FAMILY. This redeems the SAME single-use, 15-minute
// ticket (`aud: landfall-edge-ticket`, behind an opaque `/j/<code>`) for the
// SAME 8-hour session (`aud: landfall-edge`, claim `edge:{slug,incidentId}`)
// that `external/landfall-cli` already redeems, through the same shipped,
// unguarded `POST /j/:code/redeem` endpoint — `contracts/control-plane.md` §1
// marks the whole credential section REUSED AS-IS. The hosted MCP gateway's
// `aud: landfall-mcp` family was considered and is EXPLICITLY REJECTED: a
// different signing key, a 30-minute TTL, pinned to one resource URL, six
// read-only capabilities, and "refused by every other interface in the
// platform". It exists for third-party assistants that cannot run a local
// process; Edge is first-party, local, and needs the full write surface.
//
// ⚠️ THE PANEL PARSES THE LINK; THE DAEMON DOES THE REDEEM. The panel never
// holds the resulting session — `contracts/panel-daemon-ipc.md` is categorical
// that no verb returns a token or a credential, and the whole reason the panel
// can authenticate by filesystem permission alone is that it has no secret to
// leak into the untrusted incident content it renders.
//
// PARSING LIVES IN `join-code.ts`, next door, so its real edge cases (a link in
// angle brackets, a link at the end of a sentence, a proxied path prefix) are
// asserted directly rather than through a rendered component.
import { useState, type FormEvent, type JSX } from 'react';

import { parseJoinCode } from './join-code';

// Re-exported so `JoinFlow.tsx` stays the one import a host needs. The parser
// itself lives in `join-code.ts` — see that file's header on why.
export { parseJoinCode, JOIN_CODE_PATTERN } from './join-code';

export interface JoinFlowProps {
  /** Hands the parsed code to the daemon, which redeems it and joins the room.
   * Resolves when the daemon has hydrated, rejects with a message to show. */
  onJoin(code: string): Promise<void>;
  busy?: boolean;
}

export function JoinFlow({ onJoin, busy }: JoinFlowProps): JSX.Element {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const code = parseJoinCode(value);
    if (!code) {
      setError(
        'That does not look like a Landfall join link. Paste the whole link, or just the code after /j/.',
      );
      return;
    }
    setError(undefined);
    setSubmitting(true);
    try {
      await onJoin(code);
      setValue('');
    } catch (cause) {
      // A join link is single-use and short-lived, so "already used" and
      // "expired" are the two most likely outcomes and both need a human to go
      // get another one. The daemon's message says which; this only makes sure
      // it is shown rather than swallowed.
      setError(cause instanceof Error ? cause.message : 'The join link could not be redeemed.');
    } finally {
      setSubmitting(false);
    }
  };

  const disabled = busy === true || submitting;

  return (
    <form className="edge-join" onSubmit={(e) => void submit(e)}>
      <label htmlFor="edge-join-code">Join a war room</label>
      <input
        id="edge-join-code"
        type="text"
        // No `autoFocus`. The window has been a regular, activating window
        // since 2026-09-11 (`main.ts`'s header records the reversal of T004's
        // non-activating panel), but this form is one region of a page rather
        // than the page's purpose, and a field that grabbed focus on every
        // render would steal it from whatever the investigator was doing on
        // the same screen.
        placeholder="Paste the /j/… link"
        value={value}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => setValue(e.target.value)}
        disabled={disabled}
      />
      <button type="submit" disabled={disabled || value.trim().length === 0}>
        {disabled ? 'Joining…' : 'Join'}
      </button>
      {error ? (
        <p className="edge-join__error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
