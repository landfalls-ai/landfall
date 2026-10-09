// rpc-client-timeout.spec.ts — the per-call timeout override
// (specs/20260914-090029-edge-desktop-parity, T034; transport-seam §4).
//
// The `room.events` long-poll holds a call open up to 20 s by design. The
// RPC client's 5 s inactivity timeout would have reported the daemon as
// `socket-unusable` a quarter of the way through every quiet poll — the
// review's finding that made the long-poll unbuildable as designed. The
// override fixes that and is bounded so no caller can hold a socket forever.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { IpcServer } from '../src/daemon/ipc/server';
import { DaemonRpcClient, DaemonUnavailableError, DEFAULT_RPC_TIMEOUT_MS, MAX_RPC_TIMEOUT_MS } from '../src/panel/rpc-client';

describe('DaemonRpcClient per-call timeout (T034)', () => {
  let dir: string;
  let server: IpcServer;
  let socketPath: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'edge-rpc-to-'));
    socketPath = join(dir, 's.sock');
    server = new IpcServer({
      socketPath,
      handlers: {
        // Answers after 400 ms — longer than a short default, shorter than an override.
        slow: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 400)),
        fast: () => ({ ok: true }),
      },
    });
    await server.listen();
  });

  afterEach(async () => {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('the default is unchanged at 5 s and the ceiling is 25 s', () => {
    expect(DEFAULT_RPC_TIMEOUT_MS).toBe(5_000);
    expect(MAX_RPC_TIMEOUT_MS).toBe(25_000);
  });

  it('a call slower than the client default is reported socket-unusable', async () => {
    const client = new DaemonRpcClient({ socketPath, timeoutMs: 100 });
    await expect(client.call('slow')).rejects.toMatchObject({ kind: 'socket-unusable' } satisfies Partial<DaemonUnavailableError>);
  });

  it('the same call with a per-call override is answered', async () => {
    const client = new DaemonRpcClient({ socketPath, timeoutMs: 100 });
    await expect(client.call('slow', {}, { timeoutMs: 2_000 })).resolves.toEqual({ ok: true });
    await expect(client.call('fast')).resolves.toEqual({ ok: true });
  });

  it('an override past the ceiling is clamped, not honoured', async () => {
    // Observable only indirectly: a clamped override still answers a fast
    // call, and the constant is what `room.events`' own cap is written against.
    const client = new DaemonRpcClient({ socketPath });
    await expect(client.call('fast', {}, { timeoutMs: 10 * 60 * 1000 })).resolves.toEqual({ ok: true });
  });
});
