// cli-install.ts — the one-click `landfall` CLI install
// (specs/20260914-090029-edge-desktop-parity, T086; contracts/self-install.md
// §3; data-model §7).
//
// The Minimum tier is the CLI's own stdio MCP server (FR-032 of the Edge
// spec): Edge neither owns nor writes it. What Edge CAN do is put the CLI on
// the machine so that tier exists at all, and that is everything this file
// does: download the pinned GoReleaser asset, verify its sha256 against the
// release's `checksums.txt`, place the binary user-owned under Edge's own
// Application Support directory, and run the CLI's own installer with a
// fixed argv. Nothing here reads a path, a URL or an argument from the panel
// (`protocol.ts`'s `installComponent` note): the version is a constant bumped
// by PR, the asset name is derived from `process.arch`, the destination is
// derived from `$HOME`.
//
// ⚠️ TWO THINGS THE CLI ITSELF DECIDES, RECORDED RATHER THAN HIDDEN (T089,
// verified against v0.7.5 and the submodule at `c040288`):
//   1. `landfall install` needs the CLI's OWN session first — it opens the
//      browser to sign in when it has none. Edge's org session is not the
//      CLI's (`~/.local/state/landfall/credentials.json` is the CLI's, and
//      Edge never writes a credential file). So the registration step may
//      open the browser once; the sheet says so before the click.
//   2. The registration it writes is `{"command": "landfall"}` — the BARE name
//      (`internal/install/harnesses.go:288`). A binary that exists only at the
//      managed path resolves for Edge and not for the harness until that
//      directory is on the harness's PATH. Until the CLI writes the absolute
//      path it was invoked from (follow-up in `landfalls-ai/landfall-cli`),
//      discovery reports the Minimum tier with that one-line caveat.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { request as httpsRequest } from 'node:https';

import type { ComponentStatus } from '../ipc/protocol';
import { managedCliDir, managedCliPath, managedCliVersionPath } from './managed-paths';

export { managedCliDir, managedCliPath, managedCliVersionPath } from './managed-paths';

/** The version this Edge installs. Bumped by PR, never resolved from
 * `latest`: the same pin-test-promote rule `acp/adapters.ts` states. */
export const LANDFALL_CLI_VERSION = '0.7.5';
export const LANDFALL_CLI_RELEASES = 'https://github.com/landfalls-ai/landfall-cli/releases/download';
/** Redirect hops GitHub uses to reach its object store, plus slack. */
const MAX_REDIRECTS = 5;
/** The archive is ~5 MB; anything past this is not the asset. */
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;

/** GoReleaser's asset name for this machine, or `undefined` off macOS. */
export function cliAssetName(platform: string = process.platform, arch: string = process.arch): string | undefined {
  if (platform !== 'darwin') return undefined;
  const goArch = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'amd64' : undefined;
  return goArch ? `landfall-cli_darwin_${goArch}.tar.gz` : undefined;
}

export function cliAssetUrl(asset: string, version: string = LANDFALL_CLI_VERSION): string {
  return `${LANDFALL_CLI_RELEASES}/v${version}/${asset}`;
}

/** Parse GoReleaser's `checksums.txt` (`<sha256>  <file>` per line). */
export function checksumFor(checksums: string, asset: string): string | undefined {
  for (const line of checksums.split('\n')) {
    const m = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/i.exec(line.trim());
    if (m && m[2] === asset) return m[1]!.toLowerCase();
  }
  return undefined;
}

export function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** An HTTPS GET that follows GitHub's redirects. The test seam replaces it. */
export function httpsGet(url: string, redirects = 0): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      reject(new Error(`refusing a non-https download: ${parsed.protocol}`));
      return;
    }
    const req = httpsRequest(parsed, { method: 'GET', headers: { 'user-agent': 'landfall-edge' } }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (redirects >= MAX_REDIRECTS) {
          reject(new Error('too many redirects'));
          return;
        }
        resolve(httpsGet(new URL(res.headers.location, parsed).toString(), redirects + 1));
        return;
      }
      if (status !== 200) {
        res.resume();
        reject(new Error(`HTTP ${status} fetching ${parsed.pathname.split('/').pop() ?? parsed.pathname}`));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_DOWNLOAD_BYTES) {
          req.destroy(new Error('download exceeds the expected size'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run a command to completion, stdin closed, output captured. */
export function runCommand(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(command, args, { env, maxBuffer: 1024 * 1024, timeout: 10 * 60_000 }, (error, stdout, stderr) => {
      const code = error && typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
        ? ((error as { code: number }).code)
        : error
          ? 1
          : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

export interface CliInstallerDeps {
  /** Fetch a URL's bytes. Production: {@link httpsGet}. */
  fetch?: (url: string) => Promise<Buffer>;
  /** Run a command. Production: {@link runCommand}. */
  run?: (command: string, args: string[]) => Promise<CommandResult>;
  /** Extract the one binary out of the archive into `dir`. Production: the
   * system `tar` (always present on macOS); the test seam writes a file. */
  extract?: (archive: string, dir: string) => Promise<void>;
  home?: string;
  version?: string;
  platform?: string;
  arch?: string;
  /** Discovery's registry, so `harnessId` is validated against it and not
   * passed through. */
  knownHarnessIds?: () => string[];
  log?: (message: string, error?: unknown) => void;
}

/** `absent → installing → present | failed(reason)`; `present` is re-verified
 * on every read (the file exists), never remembered. */
export class CliInstaller {
  private readonly fetch: (url: string) => Promise<Buffer>;
  private readonly run: (command: string, args: string[]) => Promise<CommandResult>;
  private readonly extract: (archive: string, dir: string) => Promise<void>;
  private readonly home: string | undefined;
  private readonly version: string;
  private readonly asset: string | undefined;
  private readonly knownHarnessIds: () => string[];
  private readonly log: (message: string, error?: unknown) => void;
  private inFlight: Promise<void> | undefined;
  private progress: { state: 'installing' | 'failed'; reason?: string; step?: string } | undefined;

  constructor(deps: CliInstallerDeps = {}) {
    this.fetch = deps.fetch ?? httpsGet;
    this.run = deps.run ?? runCommand;
    this.extract = deps.extract ?? extractWithTar;
    this.home = deps.home;
    this.version = deps.version ?? LANDFALL_CLI_VERSION;
    this.asset = cliAssetName(deps.platform, deps.arch);
    this.knownHarnessIds = deps.knownHarnessIds ?? (() => []);
    this.log = deps.log ?? (() => undefined);
  }

  get path(): string {
    return managedCliPath(this.home);
  }

  /** What `components` reports for `landfall-cli`. `pathOnPath` is discovery's
   * answer (the CLI somewhere on PATH), which wins over the managed copy. */
  status(pathOnPath: string | undefined): ComponentStatus {
    const base = { id: 'landfall-cli' as const, kind: 'installable' as const, displayName: 'landfall CLI' };
    if (this.progress?.state === 'installing') {
      return { ...base, state: 'installing', ...(this.progress.step ? { reason: this.progress.step } : {}) };
    }
    if (pathOnPath) return { ...base, state: 'present', path: pathOnPath };
    const placed = existsSync(this.path);
    // A failure is reported until the next attempt, even when the binary was
    // placed before the registration failed: the person clicked once and
    // must see why it did not finish, not a quiet `present`.
    if (this.progress?.state === 'failed') {
      return {
        ...base,
        state: 'failed',
        ...(placed ? { path: this.path } : {}),
        ...(this.progress.reason ? { reason: this.progress.reason } : {}),
      };
    }
    if (placed) {
      const version = readVersionFile(managedCliVersionPath(this.home));
      return {
        ...base,
        state: 'present',
        path: this.path,
        ...(version ? { version } : {}),
        reason: `installed; add ${managedCliDir(this.home)} to your PATH so your harness can run it`,
      };
    }
    return { ...base, state: 'absent' };
  }

  /**
   * Start an install. Returns once it is ACCEPTED (validated, started), never
   * once it is done — progress is read through {@link status}. A second call
   * while one runs joins it rather than downloading twice.
   */
  begin(harnessId?: string): { ok: true } | { ok: false; reason: string } {
    if (!this.asset) return { ok: false, reason: 'the landfall CLI is only installable on macOS' };
    if (harnessId !== undefined && !this.knownHarnessIds().includes(harnessId)) {
      return { ok: false, reason: 'unknown harness' };
    }
    if (!this.inFlight) {
      this.progress = { state: 'installing', step: 'downloading' };
      this.inFlight = this.install(harnessId)
        .then(() => {
          this.progress = undefined;
        })
        .catch((error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error);
          this.log('cli-install: failed', error);
          this.progress = { state: 'failed', reason };
        })
        .finally(() => {
          this.inFlight = undefined;
        });
    }
    return { ok: true };
  }

  /** For tests and for `main.ts`'s shutdown: the in-flight install, if any. */
  settled(): Promise<void> {
    return this.inFlight ?? Promise.resolve();
  }

  private async install(harnessId: string | undefined): Promise<void> {
    const asset = this.asset!;
    const [archive, checksums] = await Promise.all([
      this.fetch(cliAssetUrl(asset, this.version)),
      this.fetch(cliAssetUrl('checksums.txt', this.version)),
    ]);
    const expected = checksumFor(checksums.toString('utf8'), asset);
    if (!expected) throw new Error(`checksums.txt has no entry for ${asset}`);
    const actual = sha256(archive);
    // ⚠️ MISMATCH ⇒ NOTHING EXTRACTED. The archive is never written to the
    // managed directory before the digest matches; a staging file under
    // the same directory is removed on the way out.
    if (actual !== expected) throw new Error('checksum mismatch');

    this.progress = { state: 'installing', step: 'placing' };
    const dir = managedCliDir(this.home);
    mkdirSync(dir, { recursive: true, mode: 0o755 });
    const staging = join(dir, `.${asset}.partial`);
    const extracted = join(dir, '.extract');
    try {
      writeFileSync(staging, archive, { mode: 0o600 });
      rmSync(extracted, { recursive: true, force: true });
      mkdirSync(extracted, { recursive: true });
      await this.extract(staging, extracted);
      const binary = join(extracted, 'landfall');
      if (!existsSync(binary)) throw new Error('the archive has no landfall binary');
      chmodSync(binary, 0o755);
      renameSync(binary, this.path);
      writeFileSync(managedCliVersionPath(this.home), `${this.version}\n`, 'utf8');
    } finally {
      rmSync(staging, { force: true });
      rmSync(extracted, { recursive: true, force: true });
    }
    // A file Edge wrote itself carries no quarantine attribute; clearing it
    // is belt-and-braces for a `tar` that preserves one, and its failure is
    // not an install failure.
    await this.run('/usr/bin/xattr', ['-d', 'com.apple.quarantine', this.path]);

    if (harnessId === undefined) return;
    this.progress = { state: 'installing', step: `registering with ${harnessId}` };
    // The CLI's OWN installer, fixed argv (self-install §3). `--yes` answers
    // its prompts; `--only` names the one harness the responder chose.
    const result = await this.run(this.path, ['install', '--yes', '--only', harnessId]);
    if (result.code !== 0) {
      const last = result.stderr.trim().split('\n').filter(Boolean).pop() ?? `exit ${String(result.code)}`;
      throw new Error(`landfall install: ${last}`);
    }
  }
}

function readVersionFile(path: string): string | undefined {
  try {
    const value = readFileSync(path, 'utf8').trim();
    return value || undefined;
  } catch {
    return undefined;
  }
}

/** The system `tar`, extracting only the binary. */
function extractWithTar(archive: string, dir: string): Promise<void> {
  return runCommand('/usr/bin/tar', ['-xzf', archive, '-C', dir, 'landfall']).then((result) => {
    if (result.code !== 0) throw new Error(`tar: ${result.stderr.trim() || `exit ${String(result.code)}`}`);
  });
}
