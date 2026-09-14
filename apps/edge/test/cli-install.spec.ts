// cli-install.spec.ts — the one-click `landfall` CLI install
// (specs/20260914-090029-edge-desktop-parity, T088; contracts/self-install.md
// §3; data-model §7).
//
// A stub release: an in-memory map of the two URLs the installer fetches
// (the pinned archive and `checksums.txt`), a real gzip tarball built here,
// a fake `run` that records argv. Nothing leaves the sandbox home.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CliInstaller,
  LANDFALL_CLI_VERSION,
  checksumFor,
  cliAssetName,
  cliAssetUrl,
  managedCliDir,
  managedCliPath,
  managedCliVersionPath,
  sha256,
} from '../src/daemon/harness/cli-install';
import { MANAGED_CLI_PATH_CAVEAT, discoverHarnesses } from '../src/daemon/harness/discover';
import { componentStatuses } from '../src/daemon/harness/components';
import { createWriteVerbs } from '../src/daemon/ipc/write-verbs';
import { createUs5Sandbox, type Us5Sandbox } from './support/us5-sandbox';

const ASSET = cliAssetName('darwin', 'arm64')!;

/** A real `.tar.gz` holding `landfall`, `LICENSE`, `README.md` — the release's
 * own layout — so the production `tar` extraction can be exercised too. */
function buildArchive(dir: string, binaryBody = '#!/bin/sh\necho landfall\n'): Buffer {
  const src = join(dir, 'src');
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, 'landfall'), binaryBody, { mode: 0o755 });
  writeFileSync(join(src, 'LICENSE'), 'MIT\n');
  writeFileSync(join(src, 'README.md'), '# landfall\n');
  const archive = join(dir, ASSET);
  execFileSync('/usr/bin/tar', ['-czf', archive, '-C', src, 'landfall', 'LICENSE', 'README.md']);
  return readFileSync(archive);
}

interface Stub {
  fetch: (url: string) => Promise<Buffer>;
  runs: Array<{ command: string; args: string[] }>;
  run: (command: string, args: string[]) => Promise<{ code: number | null; stdout: string; stderr: string }>;
  fetched: string[];
}

function stubRelease(archive: Buffer, options: { checksum?: string; installExit?: number } = {}): Stub {
  const digest = options.checksum ?? sha256(archive);
  const checksums = `${'0'.repeat(64)}  landfall-cli_darwin_amd64.tar.gz\n${digest}  ${ASSET}\n`;
  const files = new Map<string, Buffer>([
    [cliAssetUrl(ASSET), archive],
    [cliAssetUrl('checksums.txt'), Buffer.from(checksums)],
  ]);
  const runs: Stub['runs'] = [];
  const fetched: string[] = [];
  return {
    fetched,
    runs,
    fetch: (url) => {
      fetched.push(url);
      const body = files.get(url);
      return body ? Promise.resolve(body) : Promise.reject(new Error(`HTTP 404 fetching ${url}`));
    },
    run: (command, args) => {
      runs.push({ command, args });
      const code = args[0] === 'install' ? (options.installExit ?? 0) : 0;
      return Promise.resolve({ code, stdout: '', stderr: code === 0 ? '' : 'landfall: sign-in was cancelled\n' });
    },
  };
}

describe('the pin and the release layout', () => {
  it('names GoReleaser assets from the machine arch, on macOS only', () => {
    expect(cliAssetName('darwin', 'arm64')).toBe('landfall-cli_darwin_arm64.tar.gz');
    expect(cliAssetName('darwin', 'x64')).toBe('landfall-cli_darwin_amd64.tar.gz');
    expect(cliAssetName('linux', 'x64')).toBeUndefined();
    expect(cliAssetUrl(ASSET)).toBe(
      `https://github.com/landfalls-ai/landfall-cli/releases/download/v${LANDFALL_CLI_VERSION}/${ASSET}`,
    );
  });

  it('reads the asset line out of checksums.txt and ignores the others', () => {
    const text = `aa${'0'.repeat(62)}  landfall-cli_darwin_amd64.tar.gz\nbb${'1'.repeat(62)}  ${ASSET}\n`;
    expect(checksumFor(text, ASSET)).toBe(`bb${'1'.repeat(62)}`);
    expect(checksumFor(text, 'nope.tar.gz')).toBeUndefined();
  });

  it('places the CLI under Edge\'s own Application Support directory, user-owned', () => {
    expect(managedCliPath('/Users/x')).toBe('/Users/x/Library/Application Support/ai.landfalls.edge/bin/landfall');
    expect(managedCliVersionPath('/Users/x')).toBe(join(managedCliDir('/Users/x'), 'landfall.version'));
  });
});

describe('CliInstaller — absent → installing → present | failed', () => {
  let home: string;
  let work: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'edge-cli-home-'));
    work = mkdtempSync(join(tmpdir(), 'edge-cli-work-'));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  });

  it('a matching checksum places the binary (0755), records the version, and registers with the harness', async () => {
    const archive = buildArchive(work);
    const stub = stubRelease(archive);
    const installer = new CliInstaller({ fetch: stub.fetch, run: stub.run, home, platform: 'darwin', arch: 'arm64', knownHarnessIds: () => ['claude-code'] });

    expect(installer.status(undefined).state).toBe('absent');
    expect(installer.begin('claude-code')).toEqual({ ok: true });
    // Accepted, not done: the status is the progress.
    expect(installer.status(undefined)).toMatchObject({ id: 'landfall-cli', kind: 'installable', state: 'installing' });
    await installer.settled();

    const status = installer.status(undefined);
    expect(status).toMatchObject({ state: 'present', path: managedCliPath(home), version: LANDFALL_CLI_VERSION });
    // The PATH caveat, one line, while the CLI writes a bare `landfall`.
    expect(status.reason).toContain('add');
    expect(status.reason).toContain(managedCliDir(home));
    expect(readFileSync(managedCliPath(home), 'utf8')).toContain('echo landfall');
    expect(readFileSync(managedCliVersionPath(home), 'utf8').trim()).toBe(LANDFALL_CLI_VERSION);
    // Nothing else left in the managed directory: no staging file, no extract dir.
    expect(existsSync(join(managedCliDir(home), `.${ASSET}.partial`))).toBe(false);
    expect(existsSync(join(managedCliDir(home), '.extract'))).toBe(false);

    // Exactly two fetches, both from the compiled-in release origin.
    expect(stub.fetched.sort()).toEqual([cliAssetUrl(ASSET), cliAssetUrl('checksums.txt')].sort());
    // The installer's argv is FIXED: the CLI's own `install`, `--yes`, the one harness.
    const install = stub.runs.find((r) => r.args[0] === 'install')!;
    expect(install.command).toBe(managedCliPath(home));
    expect(install.args).toEqual(['install', '--yes', '--only', 'claude-code']);
    // And the quarantine attribute is cleared on the file Edge itself wrote.
    expect(stub.runs.some((r) => r.command === '/usr/bin/xattr' && r.args.includes('com.apple.quarantine'))).toBe(true);
  });

  it('a checksum mismatch fails the install and extracts NOTHING', async () => {
    const archive = buildArchive(work);
    const stub = stubRelease(archive, { checksum: 'f'.repeat(64) });
    const installer = new CliInstaller({ fetch: stub.fetch, run: stub.run, home, platform: 'darwin', arch: 'arm64' });
    expect(installer.begin(undefined)).toEqual({ ok: true });
    await installer.settled();
    expect(installer.status(undefined)).toMatchObject({ state: 'failed', reason: 'checksum mismatch' });
    expect(existsSync(managedCliPath(home))).toBe(false);
    expect(existsSync(managedCliDir(home))).toBe(false);
    expect(stub.runs).toEqual([]);
  });

  it('a failing registration is reported with the CLI\'s last line, and the binary stays placed', async () => {
    const stub = stubRelease(buildArchive(work), { installExit: 1 });
    const installer = new CliInstaller({ fetch: stub.fetch, run: stub.run, home, platform: 'darwin', arch: 'arm64', knownHarnessIds: () => ['codex'] });
    installer.begin('codex');
    await installer.settled();
    expect(installer.status(undefined)).toMatchObject({ state: 'failed', reason: 'landfall install: landfall: sign-in was cancelled' });
    // `present` is re-verified from the file, so the next read after a
    // failed registration still shows what IS there once progress clears.
    expect(existsSync(managedCliPath(home))).toBe(true);
  });

  it('refuses a harness id discovery does not know, and refuses off macOS, before fetching anything', () => {
    const stub = stubRelease(buildArchive(work));
    const installer = new CliInstaller({ fetch: stub.fetch, run: stub.run, home, platform: 'darwin', arch: 'arm64', knownHarnessIds: () => ['claude-code'] });
    expect(installer.begin('../../evil')).toEqual({ ok: false, reason: 'unknown harness' });
    const linux = new CliInstaller({ fetch: stub.fetch, run: stub.run, home, platform: 'linux', arch: 'x64' });
    expect(linux.begin(undefined)).toMatchObject({ ok: false });
    expect(stub.fetched).toEqual([]);
  });

  it('a second click while one install runs joins it rather than downloading twice', async () => {
    const stub = stubRelease(buildArchive(work));
    const installer = new CliInstaller({ fetch: stub.fetch, run: stub.run, home, platform: 'darwin', arch: 'arm64' });
    installer.begin(undefined);
    installer.begin(undefined);
    await installer.settled();
    expect(stub.fetched.filter((u) => u.endsWith(ASSET))).toHaveLength(1);
  });

  it('the CLI on PATH wins over the managed copy, with no caveat', () => {
    const installer = new CliInstaller({ home, platform: 'darwin', arch: 'arm64' });
    expect(installer.status('/opt/homebrew/bin/landfall')).toEqual({
      id: 'landfall-cli',
      kind: 'installable',
      displayName: 'landfall CLI',
      state: 'present',
      path: '/opt/homebrew/bin/landfall',
    });
  });
});

describe('discovery accepts the managed path, with the one-line PATH caveat', () => {
  let sandbox: Us5Sandbox;
  beforeEach(() => {
    sandbox = createUs5Sandbox();
  });
  afterEach(() => sandbox.cleanup());

  it('Minimum becomes available once the managed binary exists, and says what to add to PATH', () => {
    sandbox.installBinary('claude');
    const managed = join(sandbox.home, 'managed', 'landfall');
    const find = () => discoverHarnesses({ readConfig: () => undefined, managedCliPath: managed }).find((h) => h.id === 'claude-code')!;
    const before = find().tiers.find((t) => t.tier === 'minimum')!;
    expect(before.available).toBe(false);

    mkdirSync(join(managed, '..'), { recursive: true });
    writeFileSync(managed, '#!/bin/sh\n', { mode: 0o755 });
    const after = find().tiers.find((t) => t.tier === 'minimum')!;
    expect(after.available).toBe(true);
    expect(after.caveats).toContain(MANAGED_CLI_PATH_CAVEAT);

    // On PATH: available, and the caveat is gone.
    sandbox.installBinary('landfall');
    expect(find().tiers.find((t) => t.tier === 'minimum')!.caveats).not.toContain(MANAGED_CLI_PATH_CAVEAT);
  });
});

describe('`components` and `installComponent` (data-model §7)', () => {
  it('folds bundled, installable and third-party pieces, each with a state and where to get it', () => {
    const list = componentStatuses({
      config: () => ({ source: 'bundled', path: '/App/Resources/edge-config.json' }),
      cli: () => ({ id: 'landfall-cli', kind: 'installable', displayName: 'landfall CLI', state: 'absent' }),
      harnesses: () => [{ id: 'cursor', installed: true } as never],
      buzz: () => ({ installed: false, reason: 'not-installed' }),
      updater: () => ({ present: false, reason: 'unsigned build: update by downloading the new DMG' }),
    });
    const byId = new Map(list.map((c) => [c.id, c]));
    expect(byId.get('control-plane-config')).toMatchObject({ kind: 'bundled', state: 'present', path: '/App/Resources/edge-config.json' });
    // No bundle under a bare test run: the adapters are honestly absent.
    expect(byId.get('adapter:claude-code')).toMatchObject({ kind: 'bundled', state: 'absent', version: '0.70.0' });
    expect(byId.get('adapter:codex')).toMatchObject({ kind: 'bundled', state: 'absent', version: '1.7.0' });
    expect(byId.get('landfall-cli')).toMatchObject({ kind: 'installable', state: 'absent' });
    expect(byId.get('updater')).toMatchObject({ kind: 'bundled', state: 'absent' });
    expect(byId.get('harness:cursor')).toMatchObject({ kind: 'third-party', state: 'present', obtainFrom: 'https://cursor.com' });
    expect(byId.get('harness:claude-code')).toMatchObject({ kind: 'third-party', state: 'absent', reason: 'Not installed — get it from Anthropic' });
    expect(byId.get('buzz-desktop')).toMatchObject({ kind: 'third-party', state: 'absent', obtainFrom: 'https://buzz.app' });
    // Every third-party piece says where to get it; nothing is a dead end.
    for (const c of list.filter((c) => c.kind === 'third-party')) expect(c.obtainFrom).toMatch(/^https:\/\//);
  });

  it('the write verb admits only the closed enum and hands the daemon the id and harness, nothing else', () => {
    const calls: Array<[string, string | undefined]> = [];
    const verbs = createWriteVerbs({
      spool: {} as never,
      room: () => undefined,
      drain: () => undefined,
      installComponent: (id, harnessId) => {
        calls.push([id, harnessId]);
        return harnessId === 'nope' ? { ok: false, reason: 'unknown harness' } : { ok: true };
      },
    });
    const call = (params: Record<string, unknown>) => verbs.installComponent!(params) as { outcome: string; reason?: string };
    expect(call({ id: 'landfall-cli', idempotencyKey: 'k1' })).toMatchObject({ outcome: 'accepted' });
    expect(call({ id: 'landfall-cli', harnessId: 'claude-code', idempotencyKey: 'k2' })).toMatchObject({ outcome: 'accepted' });
    expect(call({ id: 'landfall-cli', harnessId: 'nope', idempotencyKey: 'k3' })).toMatchObject({ outcome: 'rejected-locally', reason: 'unknown harness' });
    expect(call({ id: 'updater', idempotencyKey: 'k4' })).toMatchObject({ outcome: 'rejected-locally', reason: 'Landfall Edge cannot install that' });
    expect(call({ id: 'landfall-cli' })).toMatchObject({ outcome: 'rejected-locally' });
    expect(calls).toEqual([['landfall-cli', undefined], ['landfall-cli', 'claude-code'], ['landfall-cli', 'nope']]);
    // Without a daemon behind it: an honest refusal, never a silent claim.
    const bare = createWriteVerbs({ spool: {} as never, room: () => undefined, drain: () => undefined });
    expect(bare.installComponent!({ id: 'landfall-cli', idempotencyKey: 'k' })).toMatchObject({ outcome: 'rejected-locally' });
  });
});
