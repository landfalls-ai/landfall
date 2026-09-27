// process-split.spec.ts — Landfall Edge T026.
//
// THE WHOLE REASON THERE ARE TWO PROCESSES, asserted: quitting or CRASHING the
// panel leaves the daemon's capture, mirror, control-plane connection and any
// live ACP pipe untouched (FR-040, SC-012, US5 AC6). This is quickstart.md §6's
// "run the real split".
//
// ⚠️ IT MUST RUN THE TWO-PROCESS CONFIGURATION, AND THAT IS THE POINT.
// `panel/main.ts` offers an in-process daemon in dev so `nx serve edge` is one
// command, and that mode STRUCTURALLY CANNOT PROVE THIS: if the daemon lives
// inside the panel, killing the panel kills the daemon, and a test written
// against that configuration would assert the opposite of the requirement while
// reporting green. So the daemon here is a real spawned OS process, the "panel"
// is a real socket client in another one, and the panel is killed with SIGKILL —
// not closed politely, because a crash is the case the split exists for.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { join, resolve } from 'node:path';

import {
  SECOND_DAEMON_TIMEOUT_MS,
  SOCKET_TIMEOUT_MS,
  budgetFor,
  startDaemonProcess,
  type SpawnedDaemon,
} from './support/daemon-process';

const REPO_ROOT = resolve(__dirname, '..', '..', '..');

/** One JSON-RPC round trip on a fresh connection. */
async function rpc(path: string, method: string, params?: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolvePromise, reject) => {
    const socket: Socket = connect(path);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('error', reject);
    socket.on('connect', () =>
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })}\n`),
    );
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      const nl = buffer.indexOf('\n');
      if (nl === -1) return;
      socket.end();
      try {
        resolvePromise((JSON.parse(buffer.slice(0, nl)) as { result: unknown }).result);
      } catch (error) {
        reject(error);
      }
    });
  });
}

interface WhoAmI {
  pid: number;
  panels: number;
}

/**
 * ⚠️ THE DAEMON'S PID IS NOT `child.pid`. The daemon is spawned through
 * `pnpm exec ts-node`, so `child.pid` is pnpm's and the real process is its
 * descendant. Comparing against `child.pid` produced an off-by-one that looked
 * like "the daemon restarted" — exactly the false alarm this suite must not
 * raise. The daemon reports its OWN pid over the socket instead.
 */
async function whoami(path: string): Promise<WhoAmI> {
  return (await rpc(path, 'whoami')) as WhoAmI;
}

/**
 * A stand-in "panel": a separate OS process that holds an open socket to the
 * daemon and then dies badly. A same-process socket would not exercise the
 * boundary at all.
 *
 * `process.argv[1]` — not `[2]`. Under `node -e <script> <arg>` there is no
 * script path in argv, so the first argument lands at index 1.
 */
function startPanelProcess(socketPath: string): Promise<ChildProcess> {
  const script = `
    const { connect } = require('node:net');
    const s = connect(process.argv[1]);
    s.on('connect', () => process.stdout.write('connected\\n'));
    s.on('error', () => {});
    setInterval(() => {}, 1 << 30);
  `;
  const child = spawn(process.execPath, ['-e', script, socketPath], {
    cwd: REPO_ROOT,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return new Promise((resolvePromise, reject) => {
    child.stdout?.setEncoding('utf8');
    child.stdout?.once('data', () => resolvePromise(child));
    child.once('exit', (code) => reject(new Error(`panel exited early (${code})`)));
  });
}

async function kill(child: ChildProcess, signal: NodeJS.Signals): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill(signal);
  await new Promise<void>((r) => child.once('exit', () => r()));
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error('condition never became true');
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('the panel/daemon process split (T026)', () => {
  let dir: string;
  let daemon: SpawnedDaemon;
  let socketPath: string;
  let daemonPid: number;
  /** With no panel attached, a `whoami` still sees ONE connection: its own.
   * Baselining it makes every count below relative and unambiguous. */
  let baselinePanels: number;

  beforeAll(async () => {
    // A SHORT root. The default macOS $TMPDIR (`/var/folders/<30-char id>/T/`)
    // would push this path over the 104-byte sun_path cap and the daemon would
    // refuse to start — correctly, and for a reason that has nothing to do with
    // what this file tests.
    dir = mkdtempSync('/tmp/edge-split-');
    socketPath = join(dir, 'run', 'w.sock');
    daemon = await startDaemonProcess(dir, socketPath);
    const first = await whoami(socketPath);
    daemonPid = first.pid;
    baselinePanels = first.panels;
    // Every `it` below depends on this one spawn, which is why a startup that
    // outran its deadline reported as six failures rather than one.
  }, budgetFor(SOCKET_TIMEOUT_MS));

  afterAll(async () => {
    await daemon?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('runs the daemon in a DIFFERENT process from this one', () => {
    // If this ever became the same pid, every assertion below would be vacuous:
    // the in-process shortcut passing itself off as the real split.
    expect(daemonPid).toBeGreaterThan(0);
    expect(daemonPid).not.toBe(process.pid);
  });

  it('serves the panel before, during and AFTER a panel crash', async () => {
    // 1. A real, separate panel process attaches and holds the socket open.
    const panel = await startPanelProcess(socketPath);
    await waitFor(async () => (await whoami(socketPath)).panels > baselinePanels);

    // 2. The daemon is doing work the investigator depends on.
    await rpc(socketPath, 'mirrorWrite', { id: 'before-crash', summary: 'ran a query' });
    expect(await rpc(socketPath, 'mirrorCount')).toEqual({ count: 1 });

    // 3. THE PANEL CRASHES. SIGKILL, not SIGTERM: a polite close is the easy
    //    case, and the case the split exists for is the one where the panel
    //    never gets to clean up.
    await kill(panel, 'SIGKILL');
    await waitFor(async () => (await whoami(socketPath)).panels === baselinePanels);

    // 4. THE DAEMON IS THE SAME PROCESS, still alive, still serving.
    expect((await whoami(socketPath)).pid).toBe(daemonPid);
    expect(daemon.child.exitCode).toBeNull();

    // 5. And its state is intact — not merely "the process is up", which a
    //    daemon that had lost its store would also satisfy.
    expect(await rpc(socketPath, 'mirrorCount')).toEqual({ count: 1 });

    // 6. It can still WRITE. A daemon that survived but could no longer capture
    //    would fail FR-040 just as completely as one that died.
    await rpc(socketPath, 'mirrorWrite', { id: 'after-crash', summary: 'kept working' });
    expect(await rpc(socketPath, 'mirrorCount')).toEqual({ count: 2 });
  }, 90_000);

  it('survives a POLITE panel quit identically', async () => {
    // FR-040 says "quitting OR crashing". They are different code paths on the
    // socket (`close` vs `error` + `close`), so both are exercised.
    const panel = await startPanelProcess(socketPath);
    await waitFor(async () => (await whoami(socketPath)).panels > baselinePanels);
    await kill(panel, 'SIGTERM');
    await waitFor(async () => (await whoami(socketPath)).panels === baselinePanels);
    expect((await whoami(socketPath)).pid).toBe(daemonPid);
    expect(await rpc(socketPath, 'mirrorCount')).toEqual({ count: 2 });
  }, 90_000);

  it('serves a NEW panel after the old one is gone', async () => {
    // Recovery, not just survival: launchd restarts a crashed panel, and a
    // daemon that survived but could not accept a reconnection would leave the
    // investigator with a dead window and no way back.
    const panel = await startPanelProcess(socketPath);
    await waitFor(async () => (await whoami(socketPath)).panels > baselinePanels);
    await expect(rpc(socketPath, 'status')).resolves.toMatchObject({
      daemon: { pid: daemonPid },
    });
    await kill(panel, 'SIGKILL');
  }, 90_000);

  it('refuses a SECOND daemon on the same workspace while the first holds the lock', () => {
    // The invariant `contracts/panel-daemon-ipc.md` narrows the socket layout
    // on. Proven against a genuinely running daemon rather than against a lock
    // file this test wrote itself.
    let out = '';
    try {
      out = execFileSync(
        'pnpm',
        [
          'exec',
          'ts-node',
          '--project',
          'apps/edge/tsconfig.app.json',
          resolve(__dirname, 'support', 'daemon-runner.ts'),
        ],
        {
          cwd: REPO_ROOT,
          encoding: 'utf8',
          // A second cold ts-node start, and never less slack than the 60s this
          // spawn had before the constant existed.
          timeout: SECOND_DAEMON_TIMEOUT_MS,
          env: {
            ...process.env,
            LANDFALL_EDGE_TEST_STATE_DIR: dir,
            LANDFALL_EDGE_TEST_SOCKET: socketPath,
            TS_NODE_COMPILER_OPTIONS: JSON.stringify({ module: 'commonjs', moduleResolution: 'node' }),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
    } catch (error) {
      const e = error as { stderr?: string; stdout?: string };
      out = `${String(e.stderr ?? '')}${String(e.stdout ?? '')}`;
    }
    expect(out).toContain('already running for this workspace');
    // And the FIRST daemon is untouched by the second one having tried.
    expect(daemon.child.exitCode).toBeNull();
  }, budgetFor(SECOND_DAEMON_TIMEOUT_MS));

  it('leaves the first daemon serving after the refusal', async () => {
    expect((await whoami(socketPath)).pid).toBe(daemonPid);
    expect(await rpc(socketPath, 'mirrorCount')).toEqual({ count: 2 });
  }, 30_000);
});
