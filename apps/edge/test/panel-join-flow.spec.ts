// panel-join-flow.spec.ts — Landfall Edge T054/T055.
//
// TWO SURFACES, BOTH PURE, BOTH WITH REAL EDGE CASES:
//
//   1. PARSING A PASTED JOIN LINK. An investigator pastes whatever their
//      teammate sent, mid-incident, one-handed — a bare code, a full URL, a URL
//      with the period that ended the sentence it was in, a URL a mail client
//      wrapped in angle brackets. All the same join. What must NOT parse is
//      anything outside the code's own character set, because the value goes
//      straight into a URL path.
//   2. THE THREE FAILURE STATES BEING THREE (`contracts/panel-daemon-ipc.md`'s
//      lifecycle table). "Daemon absent" and "socket unusable" have entirely
//      different fixes, and `socket-path.ts`'s header records that this project
//      has already paid once for confusing them: an over-length `sun_path` binds
//      with `EINVAL`, not `EADDRINUSE`, so it surfaced as "the daemon is not
//      running" and silently broke 14 of the Node CLI suite's 358 tests while
//      everyone looked for a dead process.
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { DaemonRpcClient, DaemonUnavailableError } from '../src/panel/rpc-client';
import { JOIN_CODE_PATTERN, parseJoinCode } from '../src/panel/ui/join-code';
import { SUN_PATH_MAX_BYTES } from '../src/daemon/ipc/socket-path';

describe('parsing a pasted /j/<code> link (T054)', () => {
  it('accepts a bare code', () => {
    expect(parseJoinCode('abc123XYZ')).toBe('abc123XYZ');
  });

  it('accepts the full link', () => {
    expect(parseJoinCode('https://app.landfalls.ai/j/abc123XYZ')).toBe('abc123XYZ');
  });

  it('accepts a link with the punctuation of the sentence it was pasted from', () => {
    expect(parseJoinCode('https://app.landfalls.ai/j/abc123XYZ.')).toBe('abc123XYZ');
    expect(parseJoinCode('(https://app.landfalls.ai/j/abc123XYZ)')).toBe('abc123XYZ');
  });

  it('accepts a link a mail client wrapped in angle brackets', () => {
    expect(parseJoinCode('<https://app.landfalls.ai/j/abc123XYZ>')).toBe('abc123XYZ');
  });

  it('accepts a deployment that mounts the API under a path prefix', () => {
    expect(parseJoinCode('https://landfalls.ai/api/j/abc123XYZ')).toBe('abc123XYZ');
  });

  it('ignores query strings and fragments, which chat clients add', () => {
    expect(parseJoinCode('https://app.landfalls.ai/j/abc123XYZ?utm=slack#top')).toBe('abc123XYZ');
  });

  it('refuses anything outside the code character set — the value becomes a URL path', () => {
    // A path traversal, a shell metacharacter and whitespace. None of these is a
    // realistic paste; all of them are what a crafted one looks like.
    expect(parseJoinCode('https://app.landfalls.ai/j/../../admin')).toBeUndefined();
    expect(parseJoinCode('abc;rm -rf /')).toBeUndefined();
    expect(parseJoinCode('abc 123')).toBeUndefined();
    expect(parseJoinCode('')).toBeUndefined();
    expect(parseJoinCode('short')).toBeUndefined();
  });

  it('refuses a URL with no /j/ segment at all', () => {
    expect(parseJoinCode('https://app.landfalls.ai/o/acme/incidents/123')).toBeUndefined();
  });

  it('bounds the code, so a pathological paste cannot become a pathological path', () => {
    expect(JOIN_CODE_PATTERN.test('a'.repeat(128))).toBe(true);
    expect(JOIN_CODE_PATTERN.test('a'.repeat(129))).toBe(false);
  });
});

describe('the panel telling the three failures apart (T055)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync('/tmp/edge-rpc-');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reports an absent daemon as absent, not as a broken socket', async () => {
    const client = new DaemonRpcClient({ socketPath: join(dir, 'nothing-here.sock') });
    await expect(client.call('status')).rejects.toMatchObject({
      name: 'DaemonUnavailableError',
      kind: 'daemon-absent',
    });
  });

  it('reports an over-length socket path as a CONFIGURATION problem, not a crashed daemon', async () => {
    // ⚠️ THE BUG THIS PROJECT HAS ALREADY PAID FOR. Checked BEFORE connecting,
    // so it can be reported as what it is; an over-length bind fails with
    // EINVAL, which no retry-on-EADDRINUSE loop ever sees.
    const tooLong = `/tmp/${'x'.repeat(SUN_PATH_MAX_BYTES)}/edge.sock`;
    const client = new DaemonRpcClient({ socketPath: tooLong });
    await expect(client.call('status')).rejects.toMatchObject({
      name: 'DaemonUnavailableError',
      kind: 'socket-unusable',
    });
    // And it SAYS so, in words that point at the fix rather than at a process.
    await client.call('status').catch((error: DaemonUnavailableError) => {
      expect(error.message).toContain('configuration problem');
      expect(error.message).toContain('XDG_STATE_HOME');
    });
  });

  it('never degrades an unusable socket into "not running"', async () => {
    // The two kinds are distinct VALUES, not two spellings of one message. A
    // panel switches on this, and collapsing them is how somebody spends an
    // afternoon restarting a daemon that was never the problem.
    const absent = await new DaemonRpcClient({ socketPath: join(dir, 'a.sock') })
      .call('status')
      .catch((e: DaemonUnavailableError) => e.kind);
    const unusable = await new DaemonRpcClient({
      socketPath: `/tmp/${'y'.repeat(SUN_PATH_MAX_BYTES)}/edge.sock`,
    })
      .call('status')
      .catch((e: DaemonUnavailableError) => e.kind);
    expect(absent).toBe('daemon-absent');
    expect(unusable).toBe('socket-unusable');
    expect(absent).not.toBe(unusable);
  });
});
