// ipc-server.spec.ts — Landfall Edge T023.
//
// Three properties, and two of them are ASSERTIONS ABOUT AN ABSENCE, which is
// the kind that rots silently if nobody writes them down:
//
//   1. THE MODES ARE THE ENTIRE ACCESS-CONTROL STORY. Node exposes no
//      `SO_PEERCRED`, so `0700` on the directory and `0600` on the socket is
//      what keeps another local user out. A umask of 022 silently turns a
//      `mkdirSync(…, { mode: 0o700 })` into 0755, which is why the server
//      chmods explicitly and why this asserts the resulting mode rather than
//      the requested one.
//   2. THERE IS NO NETWORK LISTENER. Ever. §6.1 and §8.1-8.4.
//   3. AN UNKNOWN VERB IS REFUSED WITH -32601, not ignored.
import { connect, type Socket } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { IpcServer, RUN_DIR_MODE, SOCKET_MODE } from '../src/daemon/ipc/server';
import { FORBIDDEN_VERBS, IPC_VERBS, JSON_RPC, READ_VERBS, TOOL_VERBS, WRITE_VERBS } from '../src/daemon/ipc/protocol';

/** A minimal JSON-RPC client over the socket, so the test speaks the real
 * protocol rather than calling handlers directly. */
async function rpc(path: string, method: string, params?: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket: Socket = connect(path);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('error', reject);
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })}\n`);
    });
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      const newline = buffer.indexOf('\n');
      if (newline === -1) return;
      socket.end();
      try {
        resolve(JSON.parse(buffer.slice(0, newline)));
      } catch (error) {
        reject(error);
      }
    });
  });
}

describe('the panel-daemon IPC server', () => {
  let dir: string;
  let server: IpcServer;
  let socketPath: string;

  beforeEach(async () => {
    // A SHORT temp root. The default macOS `$TMPDIR` is `/var/folders/<30-char
    // id>/T/`, which is exactly the ~112-byte problem socket-path.spec.ts is
    // about — so this suite would fail for the right reason in the wrong place.
    dir = mkdtempSync('/tmp/edge-ipc-');
    socketPath = join(dir, 'run', 'workspace.sock');
    server = new IpcServer({
      socketPath,
      handlers: {
        status: () => ({ ok: true }),
        vote: (params) => ({ outcome: 'accepted', idempotencyKey: params.idempotencyKey }),
        boom: () => {
          throw new Error('handler exploded');
        },
      },
    });
    await server.listen();
  });

  afterEach(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves a verb over newline-delimited JSON-RPC 2.0', async () => {
    await expect(rpc(socketPath, 'status')).resolves.toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { ok: true },
    });
  });

  it('creates the run directory 0700 and the socket 0600 — the WHOLE enforcement story', () => {
    // Requested mode is masked by the umask; these assert the RESULT.
    expect(statSync(join(dir, 'run')).mode & 0o777).toBe(RUN_DIR_MODE);
    expect(statSync(socketPath).mode & 0o777).toBe(SOCKET_MODE);
  });

  it('refuses an unknown method with -32601 rather than ignoring it', async () => {
    const response = (await rpc(socketPath, 'nonesuch')) as { error?: { code: number } };
    expect(response.error?.code).toBe(JSON_RPC.methodNotFound);
  });

  it('rejects a malformed frame with a parse error and stays up', async () => {
    const response = (await new Promise((resolve, reject) => {
      const socket = connect(socketPath);
      let buffer = '';
      socket.setEncoding('utf8');
      socket.on('error', reject);
      socket.on('connect', () => socket.write('not json at all\n'));
      socket.on('data', (chunk: string) => {
        buffer += chunk;
        if (buffer.includes('\n')) {
          socket.end();
          resolve(JSON.parse(buffer.split('\n')[0]));
        }
      });
    })) as { error?: { code: number } };
    expect(response.error?.code).toBe(JSON_RPC.parseError);
    // Still serving — a bad frame from one panel must not take the daemon down.
    await expect(rpc(socketPath, 'status')).resolves.toMatchObject({ result: { ok: true } });
  });

  it('reports a handler failure to THAT caller and keeps the daemon alive', async () => {
    const response = (await rpc(socketPath, 'boom')) as { error?: { code: number; message: string } };
    expect(response.error?.code).toBe(JSON_RPC.internalError);
    expect(response.error?.message).toBe('handler exploded');
    await expect(rpc(socketPath, 'status')).resolves.toMatchObject({ result: { ok: true } });
  });

  it('does not echo params back in an error — a vote reason is not error material', async () => {
    const response = (await rpc(socketPath, 'boom', { reason: 'a private note' })) as {
      error?: { message: string; data?: unknown };
    };
    expect(JSON.stringify(response)).not.toContain('a private note');
  });

  it('drops a disconnected panel without disturbing anything else', async () => {
    expect(server.connectionCount).toBe(0);
    await rpc(socketPath, 'status');
    // The client ended its own socket; the daemon's count returns to zero and
    // it keeps serving. This is the miniature of what T026 proves across a real
    // process boundary.
    await new Promise((r) => setTimeout(r, 50));
    expect(server.connectionCount).toBe(0);
    await expect(rpc(socketPath, 'status')).resolves.toMatchObject({ result: { ok: true } });
  });
});

describe('the verb surface is the contract', () => {
  it('reads are the five panel-daemon-ipc.md names, plus the three added deliberately', () => {
    // ⚠️ THE LIST IS SPELLED OUT SO A WIDENING IS A DECISION, NOT A DRIFT — the
    // whole reason `protocol.ts` says the surface is "re-derived here rather than
    // widened by default". `guardrails` was added by T161 (US6) with its reason
    // recorded beside the constant: the Full tier's PDP runs in a DIFFERENT
    // PROCESS from this daemon (the ACP proxy is spawned by the investigator's
    // editor), and without this verb it would have to open the encrypted mirror
    // as a second writer — against `data-model.md` §10's single-owner rule — or
    // fetch the rule set per tool call, which A6, SC-008 and FR-013 each forbid.
    // It returns rules, never a credential, so `FORBIDDEN_VERBS` is unaffected.
    //
    // `health` was added by T218 with its own reason recorded beside the
    // constant: it is the OPERATOR's read, a per-component verdict folded from
    // the SAME `StatusResult` the panel's `status` returns raw. T218 requires
    // the two stay distinct because collapsing them serves neither audience.
    // It returns no credential and no room content either.
    //
    // `hosts` was added by the Buzz integration (feature 20260905-104436,
    // T034/T037) with its reason beside the constant: a third-party HOST that
    // spawns Edge (Buzz Desktop) is not a harness, and the panel needs to show
    // its presence, the attachment's state and the values an owner pastes. A
    // local read, like `harnesses`; the one file it touches is parsed through
    // an allow-list that discards key material, so no credential is returned.
    //
    // `icons` (2026-09-11): a harness's own icon, read from its own app
    // bundle — the same local-read, no-credential posture as `harnesses` and
    // `hosts` above, see `protocol.ts`'s own comment beside the constant.
    expect([...READ_VERBS]).toEqual([
      'status',
      'frame',
      'timeline',
      'deliveries',
      'harnesses',
      'guardrails',
      'health',
      'hosts',
      'icons',
      // specs/20260914-090029-edge-desktop-parity (transport-seam §4/§5):
      // the long-poll behind the shared surface's live feed, and what the
      // room is waiting on from this responder. Both served from the mirror
      // and in-memory buffers, never the network — see the constant's doc.
      'room.events',
      'attention',
      // self-install §3 (T085): what this install carries, can install, or
      // must get from a vendor. Local, like `harnesses`.
      'components',
      // specs/20260922-local-room-daemon (FR-012): the CLI room daemon's rooms
      // and per-reader cursors, so the panel and the terminal agree. Local,
      // like `harnesses`, answered from a background poll's cache.
      'cliRooms',
    ]);
  });

  it('writes are the eight, and every one is a panel affordance a human uses', () => {
    expect([...WRITE_VERBS]).toEqual([
      'vote',
      'proposeOpen',
      'proposeWithdraw',
      'lineClaim',
      'lineRelease',
      'lineTransferConfirm',
      'attach',
      'detach',
      // self-install §3 (T085): the recorded widening — see the constant's
      // own note and `us6-contract-prohibited.spec.ts`'s explicit case.
      'installComponent',
    ]);
  });

  it('tool verbs are the four the MCP tool server calls, and none of them is a read or a write', () => {
    // `search`/`contribute` (feature 20260905-104436, T030) and
    // `signals.catalog`/`signals.query` (20260906-204144-data-source-sdk, T021).
    // Every one awaits the network, which is exactly why none may be a
    // `READ_VERBS` member: a read is served from the local mirror, always.
    expect([...TOOL_VERBS]).toEqual(['search', 'contribute', 'signals.catalog', 'signals.query']);
    for (const verb of TOOL_VERBS) {
      expect(IPC_VERBS as readonly string[]).toContain(verb);
      expect(READ_VERBS as readonly string[]).not.toContain(verb);
      expect(WRITE_VERBS as readonly string[]).not.toContain(verb);
    }
  });

  it('NO verb returns a token, executes a command, or writes a harness config', () => {
    // Asserted, not documented. §6.1.1's original rule is that the panel
    // authenticates by filesystem permission and never by holding a secret;
    // command execution and config writes are daemon-internal, JOURNALED
    // operations (data-model.md §11) and not panel-callable at all.
    const surface = [...READ_VERBS, ...WRITE_VERBS, ...TOOL_VERBS];
    for (const forbidden of FORBIDDEN_VERBS) {
      expect(surface).not.toContain(forbidden);
    }
  });

  it('has no network listener anywhere in the daemon IPC layer', () => {
    // A grep, deliberately. The absence of `createServer().listen(port)` is not
    // observable by calling the module, and an assertion about an absence has
    // to be written down or it decays into a comment nobody re-checks.
    const source = readFileSync(
      join(__dirname, '..', 'src', 'daemon', 'ipc', 'server.ts'),
      'utf8',
    );
    // Only the path-binding overload of listen() may appear.
    expect(source).toMatch(/server\.listen\(socketPath/);
    expect(source).not.toMatch(/listen\(\s*\d/);
    expect(source).not.toMatch(/\bhttp\b|\bhttps\b|createServer\(\s*\)\.listen\(\s*port/);
    expect(source).not.toContain('0.0.0.0');
    expect(source).not.toContain('127.0.0.1');
  });
});
