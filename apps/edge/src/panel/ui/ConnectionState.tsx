// ConnectionState.tsx — the panel says which thing is broken (Landfall Edge
// T055; `contracts/panel-daemon-ipc.md`'s lifecycle table).
//
// ⚠️ THREE FAILURES, THREE DIFFERENT ANSWERS, AND A PANEL THAT CONFLATES THEM
// SENDS PEOPLE TO THE WRONG PLACE DURING AN INCIDENT:
//
//   1. DAEMON ABSENT — Landfall Edge is not running. Offer to start it, and say
//      plainly that the harness is unaffected: `contracts/panel-daemon-ipc.md`
//      is explicit that the harness path does not involve the panel at all, and
//      FR-040/SC-012 guarantee an investigator can quit Edge and keep working.
//      An investigator who reads "Landfall is down" as "my tooling is down" and
//      stops investigating is the worst outcome this panel can produce.
//   2. SOCKET UNUSABLE — a CONFIGURATION problem, most often a `$HOME` or an
//      `XDG_STATE_HOME` that pushes the socket path over macOS's 104-byte
//      `sun_path` cap. `socket-path.ts`'s header records that this project has
//      already paid for reporting it as a crashed daemon once: over-length bind
//      fails with `EINVAL`, not `EADDRINUSE`, and it silently broke 14 of 358
//      tests in the Node CLI while everyone looked for a dead process.
//   3. CONTROL PLANE UNREACHABLE — the daemon is fine and the network is not.
//      Reads still work, from the local mirror, marked with their age (FR-004,
//      US1 AS4). This is the state where the panel must NOT look broken, because
//      it is not: it is doing exactly what it promised.
//
// ⚠️ AND GUARDRAIL STATE IS SHOWN, NOT INFERRED. `contracts/panel-daemon-ipc.md`
// is unambiguous: *"a local PDP is only as strong as the process running it, and
// FR-040/SC-012 REQUIRE that an investigator can quit Edge and keep working. So
// the panel showing 'guardrails inactive' is part of the honest framing of
// FR-037, not a nicety"* — research.md R8 records this as the limit a regulated
// buyer will otherwise misread.
import type { JSX } from 'react';

import { StatusDot, Chip } from '@landfall/warroom-ui';

import { describeAge } from '../../daemon/mirror/freshness';
import type { PanelDaemonState } from './daemon';

export interface ConnectionStateProps {
  state: PanelDaemonState;
  /** The mirror's age, from whichever read the caller just made. */
  freshnessMs?: number;
  /** Invoked for case 1. The panel offers; it never starts a process itself —
   * `protocol.ts`'s `FORBIDDEN_VERBS` keeps "spawn a process" off the IPC
   * surface entirely. */
  onStartDaemon?: () => void;
}

export function ConnectionState({
  state,
  freshnessMs,
  onStartDaemon,
}: ConnectionStateProps): JSX.Element {
  if (state.kind === 'no-bridge') {
    return (
      <Banner tone="warn" title="Not running inside Landfall Edge">
        This window has no bridge to the Edge daemon.
      </Banner>
    );
  }

  if (state.kind === 'daemon-absent') {
    return (
      <Banner tone="warn" title="Landfall Edge is not running">
        {/* The second sentence is the load-bearing one. See the header. */}
        Your harness and your investigation are unaffected — Edge is not in that path.
        {onStartDaemon ? (
          <>
            {' '}
            <button type="button" onClick={onStartDaemon}>
              Start it
            </button>
          </>
        ) : null}
      </Banner>
    );
  }

  if (state.kind === 'socket-unusable') {
    return (
      <Banner tone="danger" title="Landfall Edge cannot open its local socket">
        {/* Named as configuration, explicitly not as a crash. */}
        This is a configuration problem, not a crashed daemon. {state.message}
      </Banner>
    );
  }

  if (state.kind === 'verb-failed') {
    return (
      <Banner tone="danger" title="The daemon could not answer">
        {state.message}
      </Banner>
    );
  }

  const { controlPlane, guardrail, mirror } = state.status;
  const age = describeAge(freshnessMs ?? mirror.freshnessMs);

  return (
    <div className="edge-connection">
      <span className="edge-connection__row">
        <StatusDot tone={controlPlane.connected ? 'success' : 'warning'} />
        {controlPlane.connected ? (
          <span>Live · up to date</span>
        ) : (
          // ⚠️ THE AGE IS ALWAYS ON THE LABEL WHEN NOT CONNECTED. FR-004: last
          // known state, CLEARLY MARKED AS STALE. "Offline" alone is not the
          // requirement; "offline, showing state from 12m ago" is.
          <span>
            Offline · showing state from {age}
            {controlPlane.reason ? ` · ${controlPlane.reason}` : ''}
          </span>
        )}
      </span>
      {/* Rendered in every state, including `active`, so its absence can never
          be read as "we did not check". */}
      <Chip tone={guardrail.state === 'active' ? 'success' : 'warning'}>
        {guardrail.state === 'active'
          ? 'Guardrails active'
          : guardrail.state === 'stale'
            ? 'Guardrails enforcing a stale rule set'
            : 'Guardrails inactive'}
      </Chip>
    </div>
  );
}

/** The stale badge T053 asks for, on its own so any read can carry it. */
export function StaleBadge({
  stale,
  freshnessMs,
}: {
  stale: boolean;
  freshnessMs: number;
}): JSX.Element | null {
  if (!stale) return null;
  return <Chip tone="warning">Stale · {describeAge(freshnessMs)}</Chip>;
}

function Banner({
  tone,
  title,
  children,
}: {
  tone: 'warn' | 'danger';
  title: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <div className={`edge-banner edge-banner--${tone}`} role="status">
      <strong>{title}</strong>
      <div>{children}</div>
    </div>
  );
}
