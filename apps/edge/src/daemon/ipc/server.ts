// server.ts — the panel⇄daemon Unix-domain-socket JSON-RPC 2.0 server
// (Landfall Edge T023; `contracts/panel-daemon-ipc.md`).
//
// ⚠️ THE DIRECTORY MODE IS THE ENTIRE ENFORCEMENT STORY, and that is not a
// shortcut — it is the honest description of what Node can do. Node exposes no
// `SO_PEERCRED`, so there is no way to ask the kernel who is on the other end of
// this socket. `EDGE_AGENT_INTEGRATION.md` §6.1.1 says so explicitly and
// `contracts/panel-daemon-ipc.md` repeats it: `0700` on the directory and `0600`
// on the socket is what keeps another local user out. Anything else written here
// about "authentication" would be theatre.
//
// ⚠️ NO NETWORK LISTENER, EVER. §6.1 and §8.1-8.4: the bridge must not listen on
// a public network interface. This server binds a filesystem path and nothing
// else, and `test/ipc-no-network-listener.spec.ts` asserts it rather than
// trusting this comment — an assertion about an absence is exactly the kind that
// rots silently.
import { chmodSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { dirname } from 'node:path';

import {
  JSON_RPC,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from './protocol';
import { assertSocketPathFits } from './socket-path';

/** `0700` on the run directory, `0600` on the socket. See the header. */
export const RUN_DIR_MODE = 0o700;
export const SOCKET_MODE = 0o600;

/** A handler for one verb. Returns the JSON-RPC `result`. Throwing produces a
 * JSON-RPC error response; it never kills the daemon. */
export type VerbHandler = (params: Record<string, unknown>) => Promise<unknown> | unknown;

export interface IpcServerOptions {
  socketPath: string;
  handlers: Readonly<Record<string, VerbHandler>>;
  /** Injected so the daemon's own logger is used and tests stay silent. */
  onError?: (message: string, error: unknown) => void;
}

/**
 * Frame one JSON-RPC message per line. Newline-delimited JSON, the same shape
 * the CLI's MCP stdio server uses.
 *
 * The buffer is BOUNDED. An unbounded line accumulator on a local socket is a
 * memory exhaustion any local process could trigger, and the panel never sends
 * anything close to this — a vote body is a few hundred bytes.
 */
export const MAX_FRAME_BYTES = 1024 * 1024;

export class IpcServer {
  private server?: Server;
  private readonly sockets = new Set<Socket>();

  constructor(private readonly options: IpcServerOptions) {
    // BEFORE listen(), always. See socket-path.ts's header for the 14 tests
    // this ordering is paying for.
    assertSocketPathFits(options.socketPath);
  }

  async listen(): Promise<void> {
    const { socketPath } = this.options;
    const dir = dirname(socketPath);
    mkdirSync(dir, { recursive: true, mode: RUN_DIR_MODE });
    // `mkdirSync`'s mode is masked by the process umask, so a umask of 022
    // silently yields 0755 — which is precisely the mode this design depends on
    // NOT being. Set it explicitly afterwards.
    chmodSync(dir, RUN_DIR_MODE);

    // A stale socket file from a killed daemon makes `listen` fail with
    // EADDRINUSE. Removing it is safe ONLY because of the single-instance lock
    // in `main.ts`: with the lock held, nothing else can be listening, so a
    // socket file here is by definition a corpse. Without that lock this would
    // be a race that silently steals a live daemon's socket, which is why the
    // lock is asserted rather than assumed.
    this.unlinkIfSocket(socketPath);

    const server = createServer((socket) => this.onConnection(socket));
    this.server = server;

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(socketPath, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    chmodSync(socketPath, SOCKET_MODE);
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    const server = this.server;
    if (!server) return;
    this.server = undefined;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    this.unlinkIfSocket(this.options.socketPath);
  }

  /** How many panels are currently connected. Exposed for `status` and for the
   * process-split test, which has to prove the daemon SURVIVES their loss. */
  get connectionCount(): number {
    return this.sockets.size;
  }

  private unlinkIfSocket(path: string): void {
    try {
      if (statSync(path).isSocket()) unlinkSync(path);
    } catch {
      // Absent, or not ours to remove. Either way `listen` will report the real
      // problem; guessing here would only hide it.
    }
  }

  private onConnection(socket: Socket): void {
    this.sockets.add(socket);
    let buffer = '';

    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer, 'utf8') > MAX_FRAME_BYTES) {
        // Refuse rather than grow. The panel never sends anything near this.
        this.write(socket, {
          jsonrpc: '2.0',
          id: null,
          error: { code: JSON_RPC.invalidRequest, message: 'frame too large' },
        });
        socket.destroy();
        return;
      }
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.trim().length > 0) void this.handleLine(socket, line);
        newline = buffer.indexOf('\n');
      }
    });

    // A panel that quits, crashes or is killed closes this socket. THAT IS ALL
    // IT DOES. The daemon's capture, mirror, control-plane connection and any
    // live ACP pipe are untouched — FR-040, SC-012, US5 AC6, and the entire
    // reason these are two processes.
    const drop = () => {
      this.sockets.delete(socket);
    };
    socket.on('close', drop);
    socket.on('error', (error) => {
      drop();
      this.options.onError?.('panel socket error', error);
    });
  }

  private async handleLine(socket: Socket, line: string): Promise<void> {
    let request: JsonRpcRequest;
    try {
      request = JSON.parse(line) as JsonRpcRequest;
    } catch {
      this.write(socket, {
        jsonrpc: '2.0',
        id: null,
        error: { code: JSON_RPC.parseError, message: 'parse error' },
      });
      return;
    }

    const id = request?.id ?? null;
    if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') {
      this.write(socket, {
        jsonrpc: '2.0',
        id,
        error: { code: JSON_RPC.invalidRequest, message: 'invalid request' },
      });
      return;
    }

    const handler = this.options.handlers[request.method];
    if (!handler) {
      // -32601 is normative for an unrecognized method, and it is what the ACP
      // SDK does for the same case (`contracts/acp-extension.md` §0 Correction
      // 2). A verb that is not in the surface is not silently ignored.
      this.write(socket, {
        jsonrpc: '2.0',
        id,
        error: { code: JSON_RPC.methodNotFound, message: `unknown method: ${request.method}` },
      });
      return;
    }

    try {
      const result = await handler(request.params ?? {});
      this.write(socket, { jsonrpc: '2.0', id: id as number | string, result });
    } catch (error) {
      // A handler failure is reported to THIS caller and nothing else. It never
      // takes the daemon down, because the daemon is the half the investigator's
      // harness depends on and the panel is the replaceable one.
      this.options.onError?.(`ipc handler failed: ${request.method}`, error);
      this.write(socket, {
        jsonrpc: '2.0',
        id,
        error: {
          code: JSON_RPC.internalError,
          // The message, never the stack and never the params: a params echo on
          // a write verb would put a vote reason into an error path.
          message: error instanceof Error ? error.message : 'internal error',
        },
      });
    }
  }

  private write(socket: Socket, response: JsonRpcResponse): void {
    if (socket.destroyed) return;
    socket.write(`${JSON.stringify(response)}\n`);
  }
}
