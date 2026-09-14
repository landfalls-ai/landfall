// edge-config.spec.ts — the bundled control-plane config and its precedence
// (specs/20260914-090029-edge-desktop-parity, T007/T008/T016;
// contracts/self-install.md §1).
//
// ⚠️ WHY THIS EXISTS. Every packaged install before 2026-09-14 threw
// "Landfall Edge does not know which web app to open for sign-in" on its first
// sign-in click, because nothing — not the MDM plist, not the DMG's
// self-registered LaunchAgent, not the release workflow — set
// `LANDFALL_API_BASE`/`LANDFALL_WEB_BASE`, and the daemon had no other source.
// `build/edge-config.json` is now shipped in `Contents/Resources` and read as
// the LOWEST-priority source. These specs pin the order: constructor options,
// then the environment, then the bundled file, then a named error. The order
// matters in both directions — a developer's environment must beat the shipped
// default, and the shipped default must never beat an explicit choice.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EdgeDaemon } from '../src/daemon/main';
import { InMemoryMirrorKeyStore } from '../src/daemon/mirror/crypto';

const BUNDLED = {
  apiBase: 'https://api.bundled.example',
  webBase: 'https://app.bundled.example',
  updateFeed: 'https://dl.bundled.example',
};

describe('the bundled edge-config.json (T008/T016)', () => {
  let dir: string;
  let bundledConfigPath: string;
  const savedEnv = { api: process.env.LANDFALL_API_BASE, web: process.env.LANDFALL_WEB_BASE };

  const daemonWith = (options: { apiBase?: string; webBase?: string; bundledConfigPath?: string }): EdgeDaemon =>
    new EdgeDaemon({
      socketPath: join(dir, 'run', 't.sock'),
      lockPath: join(dir, 'run', 't.pid'),
      dbPath: join(dir, 'mirror', 't.db'),
      keyStore: new InMemoryMirrorKeyStore(),
      ...options,
    });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lf-edge-config-'));
    bundledConfigPath = join(dir, 'edge-config.json');
    writeFileSync(bundledConfigPath, JSON.stringify(BUNDLED), 'utf8');
    delete process.env.LANDFALL_API_BASE;
    delete process.env.LANDFALL_WEB_BASE;
  });

  afterEach(() => {
    if (savedEnv.api === undefined) delete process.env.LANDFALL_API_BASE;
    else process.env.LANDFALL_API_BASE = savedEnv.api;
    if (savedEnv.web === undefined) delete process.env.LANDFALL_WEB_BASE;
    else process.env.LANDFALL_WEB_BASE = savedEnv.web;
    rmSync(dir, { recursive: true, force: true });
  });

  it('is read when options and environment are both absent, and status says so', () => {
    const daemon = daemonWith({ bundledConfigPath });
    expect(daemon.configSummary()).toEqual({
      apiBase: BUNDLED.apiBase,
      webBase: BUNDLED.webBase,
      source: 'bundled',
    });
  });

  it('the environment wins over the bundled file', () => {
    process.env.LANDFALL_API_BASE = 'https://api.env.example';
    process.env.LANDFALL_WEB_BASE = 'https://app.env.example';
    const daemon = daemonWith({ bundledConfigPath });
    expect(daemon.configSummary()).toEqual({
      apiBase: 'https://api.env.example',
      webBase: 'https://app.env.example',
      source: 'env',
    });
  });

  it('constructor options win over the environment', () => {
    process.env.LANDFALL_API_BASE = 'https://api.env.example';
    process.env.LANDFALL_WEB_BASE = 'https://app.env.example';
    const daemon = daemonWith({
      bundledConfigPath,
      apiBase: 'https://api.options.example',
      webBase: 'https://app.options.example',
    });
    expect(daemon.configSummary()).toEqual({
      apiBase: 'https://api.options.example',
      webBase: 'https://app.options.example',
      source: 'options',
    });
  });

  it('a partial higher-priority source is filled from the next one down, per field', () => {
    // A developer who only overrides the API (say, against a local core-api)
    // still gets the shipped web app for the browser handoff.
    process.env.LANDFALL_API_BASE = 'https://api.env.example';
    const daemon = daemonWith({ bundledConfigPath });
    expect(daemon.configSummary()).toEqual({
      apiBase: 'https://api.env.example',
      webBase: BUNDLED.webBase,
      source: 'env',
    });
  });

  it('a missing or malformed bundled file reads as unset, never as localhost', () => {
    expect(daemonWith({ bundledConfigPath: join(dir, 'absent.json') }).configSummary()).toEqual({
      source: 'unset',
    });
    writeFileSync(bundledConfigPath, '{ not json', 'utf8');
    expect(daemonWith({ bundledConfigPath }).configSummary()).toEqual({ source: 'unset' });
  });

  it('non-string fields in the bundled file are ignored rather than trusted', () => {
    writeFileSync(bundledConfigPath, JSON.stringify({ apiBase: 42, webBase: '' }), 'utf8');
    expect(daemonWith({ bundledConfigPath }).configSummary()).toEqual({ source: 'unset' });
  });

  it('the shipped build/edge-config.json names the production control plane', () => {
    const daemon = daemonWith({ bundledConfigPath: join(__dirname, '..', 'build', 'edge-config.json') });
    expect(daemon.configSummary()).toEqual({
      apiBase: 'https://api.landfalls.ai',
      webBase: 'https://app.landfalls.ai',
      source: 'bundled',
    });
  });
});
