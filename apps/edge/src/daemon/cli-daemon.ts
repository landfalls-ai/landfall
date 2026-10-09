// cli-daemon.ts — the panel's view of the `landfall` CLI's room daemon
// (feature 20260922-local-room-daemon, US5 / FR-012).
//
// Since CLI v0.8.0 one `landfall daemon` per user owns every room the machine's
// coding agents have joined and keeps a cursor PER READER: the person's agent,
// the person's terminal, any helper. The panel is another reader of the same
// rooms, and FR-012 asks that it show the same room and the same untold count
// the person's terminal shows, from the same source, rather than a second view
// that can disagree.
//
// ⚠️ A LOCAL-MACHINE READ, LIKE `harnesses`. The CLI daemon's socket is a Unix
// socket under the user's own runtime dir; no network, no credential, no room
// content beyond what `landfall rooms` prints (room ids, reader names, cursors,
// connection state). It is polled in the background every few seconds and the
// read verb answers from the cache, because `read-verbs.ts` is synchronous by
// contract and must never await anything.
//
// WHERE THE SOCKET IS. The CLI's `hooks.RuntimeDir`: `$XDG_RUNTIME_DIR/landfall`
// when set (Linux), else `~/.local/state/landfall/run` (macOS, where
// XDG_RUNTIME_DIR is unset). `daemon.sock` sits directly under it. Absence is
// the common case (no agent has joined a room from this machine) and means
// `available: false`, never an error.
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface CliDaemonReader {
  name: string;
  kind: string;
  host: string;
  cursor: number;
  connected: boolean;
  workspaceKey?: string;
}

export interface CliDaemonRoom {
  roomKey: string;
  incidentId: string;
  slug: string;
  connection: string;
  readers: CliDaemonReader[];
  maxSeq: number;
}

/** What the `cliRooms` read verb returns. */
export interface CliDaemonRooms {
  /** A daemon answered on the last poll. */
  available: boolean;
  /** Where the daemon was looked for, so a person can check. */
  socketPath: string;
  /** Epoch ms of the last successful answer, or undefined if none yet. */
  lastAnsweredAtMs?: number;
  rooms: CliDaemonRoom[];
}

/** The CLI daemon's socket path for this user (mirrors the Go `hooks.RuntimeDir`). */
export function cliDaemonSocketPath(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const runtime = env['XDG_RUNTIME_DIR'];
  const base = runtime && runtime.length > 0 ? join(runtime, 'landfall') : join(home, '.local', 'state', 'landfall', 'run');
  return join(base, 'daemon.sock');
}

/** One request, one JSON line back, over the CLI daemon's socket. */
export function queryCliDaemon(socketPath: string, op: string, timeoutMs = 1000): Promise<Record<string, unknown> | undefined> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: Record<string, unknown> | undefined): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const socket = createConnection(socketPath);
    socket.setTimeout(timeoutMs);
    let buffer = '';
    socket.on('connect', () => socket.write(`${JSON.stringify({ op })}\n`));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const nl = buffer.indexOf('\n');
      if (nl >= 0) {
        try {
          done(JSON.parse(buffer.slice(0, nl)) as Record<string, unknown>);
        } catch {
          done(undefined);
        }
        socket.destroy();
      }
    });
    socket.on('timeout', () => {
      socket.destroy();
      done(undefined);
    });
    socket.on('error', () => done(undefined));
    socket.on('close', () => done(undefined));
  });
}

/**
 * Polls the CLI daemon and caches its rooms for the synchronous read verb.
 * Cheap when no daemon exists (one failed connect per interval), and a stopped
 * watcher holds no timer, so it can never keep the Edge daemon alive.
 */
export class CliDaemonWatcher {
  private timer: NodeJS.Timeout | undefined;
  private state: CliDaemonRooms;

  constructor(
    private readonly options: { socketPath?: string; intervalMs?: number; query?: typeof queryCliDaemon } = {},
  ) {
    this.state = { available: false, socketPath: options.socketPath ?? cliDaemonSocketPath(), rooms: [] };
  }

  get current(): CliDaemonRooms {
    return this.state;
  }

  async pollOnce(): Promise<CliDaemonRooms> {
    const query = this.options.query ?? queryCliDaemon;
    const answer = await query(this.state.socketPath, 'rooms');
    if (!answer || answer['ok'] !== true) {
      this.state = { ...this.state, available: false, rooms: [] };
      return this.state;
    }
    const rooms = Array.isArray(answer['rooms']) ? (answer['rooms'] as CliDaemonRoom[]) : [];
    this.state = { available: true, socketPath: this.state.socketPath, lastAnsweredAtMs: Date.now(), rooms };
    return this.state;
  }

  start(): void {
    if (this.timer) return;
    void this.pollOnce();
    this.timer = setInterval(() => void this.pollOnce(), this.options.intervalMs ?? 5000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
