// cli-daemon.spec.ts — the panel's view of the CLI room daemon
// (specs/20260922-local-room-daemon, FR-012).
import { createServer, type Server } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CliDaemonWatcher, cliDaemonSocketPath, queryCliDaemon } from '../src/daemon/cli-daemon';

describe('cli-daemon', () => {
  let dir: string;
  let server: Server | undefined;

  beforeEach(() => {
    // Unix socket paths are capped at 104 bytes on macOS; keep it short.
    dir = mkdtempSync(join('/tmp', 'lfcd-'));
  });
  afterEach(async () => {
    if (server) await new Promise<void>((r) => server!.close(() => r()));
    server = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it('resolves the socket path the Go CLI uses: XDG_RUNTIME_DIR/landfall, else ~/.local/state/landfall/run', () => {
    expect(cliDaemonSocketPath({ XDG_RUNTIME_DIR: '/run/user/501' }, '/Users/x')).toBe('/run/user/501/landfall/daemon.sock');
    expect(cliDaemonSocketPath({}, '/Users/x')).toBe('/Users/x/.local/state/landfall/run/daemon.sock');
  });

  it('reads rooms and readers from a daemon speaking one JSON line per request', async () => {
    const socketPath = join(dir, 'daemon.sock');
    const answer = {
      ok: true,
      v: 2,
      rooms: [
        {
          roomKey: 'http://x/o/acme/inc-1',
          incidentId: 'inc-1',
          slug: 'acme',
          connection: 'live',
          maxSeq: 41,
          readers: [
            { name: 'claude-code:ws:1', kind: 'agent', host: 'claude-code', cursor: 36, connected: true },
            { name: 'terminal:ws', kind: 'terminal', host: '', cursor: 31, connected: true },
          ],
        },
      ],
    };
    server = createServer((socket) => {
      socket.once('data', (chunk) => {
        expect(JSON.parse(chunk.toString('utf8').trim())).toEqual({ op: 'rooms' });
        socket.end(`${JSON.stringify(answer)}\n`);
      });
    });
    await new Promise<void>((r) => server!.listen(socketPath, () => r()));

    const direct = await queryCliDaemon(socketPath, 'rooms');
    expect(direct?.['ok']).toBe(true);

    const watcher = new CliDaemonWatcher({ socketPath, intervalMs: 60_000 });
    expect(watcher.current.available).toBe(false);
    const state = await watcher.pollOnce();
    expect(state.available).toBe(true);
    expect(state.rooms).toHaveLength(1);
    expect(state.rooms[0].readers.map((r) => [r.name, r.cursor])).toEqual([
      ['claude-code:ws:1', 36],
      ['terminal:ws', 31],
    ]);
    expect(state.lastAnsweredAtMs).toBeGreaterThan(0);
  });

  it('reports unavailable, never throws, when no daemon is listening', async () => {
    const watcher = new CliDaemonWatcher({ socketPath: join(dir, 'absent.sock'), intervalMs: 60_000 });
    const state = await watcher.pollOnce();
    expect(state.available).toBe(false);
    expect(state.rooms).toEqual([]);
    watcher.start();
    watcher.stop();
  });
});
