// rpc-client.ts — the MAIN process's client for the daemon's Unix socket
// (Landfall Edge T053/T055; `contracts/panel-daemon-ipc.md`).
//
// WHY THIS LIVES IN THE MAIN PROCESS AND NOT THE RENDERER. The renderer is
// sandboxed with no Node integration (`panel/main.ts`'s `webPreferences`), so it
// has no `net` and no filesystem — by design, because it renders untrusted
// incident content. The main process holds the socket and the preload bridge
// forwards one named verb at a time across it.
//
// ⚠️ THE THREE FAILURE STATES ARE DIFFERENT AND MUST STAY DIFFERENT (T055,
// `contracts/panel-daemon-ipc.md`'s lifecycle table). A client that collapsed
// them into `catch { return null }` would make the panel say "not running" for
// all three, and two of them would send whoever hit them looking in entirely the
// wrong place:
//
//   • DAEMON ABSENT — nothing is listening (`ENOENT`/`ECONNREFUSED`). The panel
//     offers to start it. The harness is unaffected either way.
//   • SOCKET UNUSABLE — the path is over macOS's 104-byte `sun_path` cap, or the
//     file exists but cannot be connected to. This is a CONFIGURATION problem (a
//     long `$HOME`, a long `XDG_STATE_HOME`), and `socket-path.ts`'s header
//     records that this project has already paid for confusing it with a
//     crashed daemon once: over-length bind fails with `EINVAL`, not
//     `EADDRINUSE`, so it surfaced as "the daemon is not running" and silently
//     broke 14 of 358 tests in the Node CLI.
//   • CONTROL PLANE UNREACHABLE — the daemon answers fine, and `status` says the
//     network is down. That is not this file's business at all; it is a field
//     on a successful response.
import { connect, type Socket } from 'node:net';

import {
  JSON_RPC,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from '../daemon/ipc/protocol';
import { socketPathFits } from '../daemon/ipc/socket-path';

/** Why the panel cannot talk to the daemon. See the header — the panel renders
 * a different affordance for each. */
export type DaemonUnavailableKind = 'daemon-absent' | 'socket-unusable';

export class DaemonUnavailableError extends Error {
  constructor(
    readonly kind: DaemonUnavailableKind,
    readonly socketPath: string,
    message: string,
  ) {
    super(message);
    this.name = 'DaemonUnavailableError';
  }
}

export interface RpcClientOptions {
  socketPath: string;
  /** Bounded so a half-open socket cannot hang the panel's first paint. */
  timeoutMs?: number;
}

export const DEFAULT_RPC_TIMEOUT_MS = 5_000;
/** The ceiling for a per-call override: `room.events` waits ≤ 20 s (its own
 * cap in `read-verbs.ts`), and this leaves the socket a margin past it. */
export const MAX_RPC_TIMEOUT_MS = 25_000;

/**
 * One request, one connection.
 *
 * Deliberately NOT a pooled, long-lived socket. The panel's traffic is a handful
 * of small reads per interaction, the daemon is on the same machine, and a
 * persistent connection would need reconnect logic, backoff and a liveness
 * story of its own — three things whose failure modes are exactly the ones this
 * file exists to keep distinguishable. Connecting per call means "is the daemon
 * there?" is answered by the operating system on every single request rather
 * than cached in a socket that may have died quietly.
 */
export class DaemonRpcClient {
  private nextId = 1;

  constructor(private readonly options: RpcClientOptions) {}

  async call<T>(method: string, params: Record<string, unknown> = {}, options: { timeoutMs?: number } = {}): Promise<T> {
    const { socketPath } = this.options;
    // Per-call override (specs/20260914-090029-edge-desktop-parity, T034): the
    // `room.events` long-poll is held open up to 20 s by design, and the
    // default 5 s inactivity timeout below would report a daemon that was
    // merely waiting as unusable. Bounded so no caller can hold a connection
    // open indefinitely.
    const timeoutMs = Math.min(MAX_RPC_TIMEOUT_MS, Math.max(1, options.timeoutMs ?? this.options.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS));
    // Checked BEFORE connecting, so an over-length path is reported as what it
    // is instead of as a connection failure.
    if (!socketPathFits(socketPath)) {
      throw new DaemonUnavailableError(
        'socket-unusable',
        socketPath,
        `The Landfall Edge socket path is too long for macOS (${socketPath.length} bytes). ` +
          'This is a configuration problem, not a crashed daemon — set XDG_STATE_HOME to a shorter path.',
      );
    }

    const request: JsonRpcRequest = {
      jsonrpc: '2.0',
      id: this.nextId++,
      method,
      params,
    };

    return new Promise<T>((resolve, reject) => {
      const socket: Socket = connect(socketPath);
      let buffer = '';
      let settled = false;

      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        socket.destroy();
        fn();
      };

      socket.setTimeout(timeoutMs, () => {
        finish(() =>
          reject(
            new DaemonUnavailableError(
              'socket-unusable',
              socketPath,
              'The Landfall Edge daemon accepted a connection but did not answer.',
            ),
          ),
        );
      });

      socket.on('error', (error: NodeJS.ErrnoException) => {
        // ENOENT: no socket file. ECONNREFUSED: a stale file with nothing
        // behind it — a daemon that was killed. Both mean "absent"; anything
        // else means the socket itself is the problem.
        const absent = error.code === 'ENOENT' || error.code === 'ECONNREFUSED';
        finish(() =>
          reject(
            new DaemonUnavailableError(
              absent ? 'daemon-absent' : 'socket-unusable',
              socketPath,
              absent
                ? 'The Landfall Edge daemon is not running.'
                : `The Landfall Edge socket could not be used: ${error.message}`,
            ),
          ),
        );
      });

      socket.on('connect', () => {
        socket.setEncoding('utf8');
        socket.write(`${JSON.stringify(request)}\n`);
      });

      socket.on('data', (chunk: string) => {
        buffer += chunk;
        const newline = buffer.indexOf('\n');
        if (newline === -1) return;
        const line = buffer.slice(0, newline);
        let response: JsonRpcResponse;
        try {
          response = JSON.parse(line) as JsonRpcResponse;
        } catch {
          finish(() => reject(new Error('The Landfall Edge daemon sent an unparseable response.')));
          return;
        }
        if ('error' in response) {
          const { code, message } = response.error;
          finish(() =>
            reject(
              new Error(
                code === JSON_RPC.methodNotFound
                  ? `This Landfall Edge daemon does not support "${method}". It is probably older than this panel.`
                  : message,
              ),
            ),
          );
          return;
        }
        finish(() => resolve(response.result as T));
      });

      socket.on('close', () => {
        finish(() =>
          reject(
            new DaemonUnavailableError(
              'daemon-absent',
              socketPath,
              'The Landfall Edge daemon closed the connection before answering.',
            ),
          ),
        );
      });
    });
  }
}
