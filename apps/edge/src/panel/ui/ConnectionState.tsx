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
// ⚠️ GUARDRAIL STATE MOVED OUT OF THIS COMPONENT (2026-09-13) — it now lives
// in `GuardrailIndicator.tsx`, mounted beside this one rather than inside it.
// `contracts/panel-daemon-ipc.md` is still unambiguous that guardrail state
// must be shown, not inferred; what changed is that it is its own compact,
// always-visible indicator rather than a chip folded into the connection
// line — the two facts (is the control plane reachable, is anything
// guarding this session) are independent and were never really one status.
//
// ⚠️ THE "CONNECTED" CASE BELOW IS DELIBERATELY MINIMAL, REVISED 2026-09-13.
// It used to spell out "not joined" and the mirror's age inline — accurate,
// but incident-scoped text shown on every page including ones with no
// incident in sight (Home, Attach, Settings), which read as a false alarm
// next to a Dashboard that was visibly working. That detail did not
// disappear: `StaleBadge` (below) already carries the SAME age marker on the
// incident header once one exists, and `Dashboard.tsx`'s own per-section
// `Stale` chips carry it for the org-wide reads. This line's only job now is
// "is Landfall Edge itself reachable" — the one fact relevant on every page.
import type { JSX } from 'react';

import { StatusDot, Chip } from '@landfall/warroom-ui';

import { describeAge } from '../../daemon/mirror/freshness';
import type { PanelDaemonState } from './daemon';

export interface ConnectionStateProps {
  state: PanelDaemonState;
  /** Invoked for case 1. The panel offers; it never starts a process itself —
   * `protocol.ts`'s `FORBIDDEN_VERBS` keeps "spawn a process" off the IPC
   * surface entirely. */
  onStartDaemon?: () => void;
}

export function ConnectionState({ state, onStartDaemon }: ConnectionStateProps): JSX.Element {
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

  const { controlPlane } = state.status;
  // ⚠️ "NOT JOINED" IS NOT A PROBLEM, AND MUST NOT READ AS ONE. `main.ts`
  // initializes `this.connection` to exactly `{ connected: false, reason:
  // 'not joined' }` before any room is ever joined — so `controlPlane.
  // connected` is false for the entire lifetime of a panel that has never
  // joined an incident, which is the common case on Home/Attach/Settings.
  // Labeling that "Reconnecting…" would claim a problem that does not exist
  // (there is nothing to reconnect to) on every page most sessions spend
  // most of their time on. A genuine drop — joined, then the socket died —
  // is the only case this warns about.
  const neverJoined = !controlPlane.connected && controlPlane.reason === 'not joined';

  return (
    <div className="edge-connection">
      <span className="edge-connection__row">
        <StatusDot tone={neverJoined ? 'neutral' : controlPlane.connected ? 'success' : 'warning'} />
        <span>{neverJoined ? 'Ready' : controlPlane.connected ? 'Connected' : 'Reconnecting…'}</span>
      </span>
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
