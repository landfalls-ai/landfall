// daemon-runner.ts — the child-process entrypoint for T026's real two-process
// run. Not a test itself; spawned by `daemon-process.ts`.
//
// It boots the real `EdgeDaemon` with an isolated state directory and an
// in-memory key, and adds three verbs the test needs to observe the daemon's
// state ACROSS the process boundary — `mirrorWrite`, `mirrorCount` and
// `whoami`. Those exist for the same reason `status` does: an assertion that the
// mirror survived a panel crash has to ask the surviving process, and reaching
// into its memory from the test process would be exactly the in-process
// shortcut this file exists to avoid.
import { InMemoryMirrorKeyStore } from '../../src/daemon/mirror/crypto';
import { EdgeDaemon } from '../../src/daemon/main';

const stateDir = process.env.LANDFALL_EDGE_TEST_STATE_DIR;
const socketPath = process.env.LANDFALL_EDGE_TEST_SOCKET;
if (!stateDir || !socketPath) {
  throw new Error('LANDFALL_EDGE_TEST_STATE_DIR and LANDFALL_EDGE_TEST_SOCKET are required');
}

// Declared before the handlers close over it, and annotated: the handlers
// reference `daemon` inside its own initializer, which TypeScript cannot infer
// a type for (TS7022).
let daemon: EdgeDaemon;

daemon = new EdgeDaemon({
  socketPath,
  lockPath: `${stateDir}/run/test.pid`,
  dbPath: `${stateDir}/mirror/test.db`,
  // Never the real Keychain in a test, and never the developer's real state
  // directory.
  keyStore: new InMemoryMirrorKeyStore(),
  handlers: {
    /** Write one capture. Stands in for the capture pipeline: what matters to
     * T026 is that the daemon can still WRITE after the panel is gone. */
    mirrorWrite: (params) => {
      daemon.store.putCapture({
        id: String(params.id),
        incidentId: '0199a0f0-0000-7000-8000-000000000001',
        kind: 'command',
        createdAt: new Date().toISOString(),
        redactionCount: 0,
        payload: { summary: String(params.summary ?? '') },
      });
      return { ok: true };
    },
    mirrorCount: () => ({ count: daemon.store.captureCount() }),
    /** The daemon's own pid, so the test can prove it is looking at the SAME
     * process before and after the panel dies, plus how many panels are
     * currently attached. */
    whoami: () => ({ pid: process.pid, panels: daemon.panelConnections }),
  },
  log: (message, error) => {
    process.stderr.write(`[daemon-runner] ${message}${error ? `: ${String(error)}` : ''}\n`);
  },
});

void daemon.start().then(
  () => {
    const shutdown = () => {
      void daemon.stop().finally(() => process.exit(0));
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  },
  (error: unknown) => {
    // The second-daemon case is a REFUSAL, not a crash: `single-instance.ts`
    // throws `DaemonAlreadyRunningError` and the test asserts on this message.
    process.stderr.write(`[daemon-runner] ${String(error)}\n`);
    process.exit(1);
  },
);
