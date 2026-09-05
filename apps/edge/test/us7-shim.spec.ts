// us7-shim.spec.ts — `landfall-edge` dispatches, and nothing else (T019).
//
// Runs build/landfall-edge.sh for real, against a throwaway app root whose two
// entries just echo their argv, so the test proves the SHAPE a third-party ACP
// client depends on: `landfall-edge acp …` reaches acp-agent.js with its args
// intact, `mcp-serve` reaches mcp-serve.js, `--version` prints, and an unknown
// subcommand fails loudly with EX_USAGE instead of hanging a stdio pipe.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SHIM = join(__dirname, '..', 'build', 'landfall-edge.sh');

describe('T019 — the landfall-edge shim', () => {
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'landfall-edge-shim-'));
    mkdirSync(join(root, 'dist', 'main'), { recursive: true });
    for (const entry of ['acp-agent', 'mcp-serve']) {
      writeFileSync(
        join(root, 'dist', 'main', `${entry}.js`),
        `console.log(${JSON.stringify(entry)} + ' ' + process.argv.slice(2).join(' '));\n`,
      );
    }
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'edge', version: '9.8.7' }));
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const run = (...args: string[]) =>
    spawnSync('bash', [SHIM, ...args], {
      encoding: 'utf8',
      env: { ...process.env, LANDFALL_EDGE_APP_ROOT: root, LANDFALL_EDGE_NODE: process.execPath },
    });

  it('acp dispatches to acp-agent.js with its arguments intact', () => {
    const out = run('acp', '--flag', 'value');
    expect(out.status).toBe(0);
    expect(out.stdout.trim()).toBe('acp-agent --flag value');
  });

  it('mcp-serve dispatches to mcp-serve.js', () => {
    const out = run('mcp-serve');
    expect(out.status).toBe(0);
    expect(out.stdout.trim()).toBe('mcp-serve');
  });

  it('--version prints the version', () => {
    const out = run('--version');
    expect(out.status).toBe(0);
    expect(out.stdout.trim()).toBe('9.8.7');
  });

  it('an unknown subcommand exits 64 with usage on stderr and nothing on stdout', () => {
    const out = run('frobnicate');
    expect(out.status).toBe(64);
    expect(out.stdout).toBe('');
    expect(out.stderr).toContain('usage: landfall-edge');
  });

  it('no subcommand at all is the same failure', () => {
    expect(run().status).toBe(64);
  });

  it('an app root without a node to run it fails with EX_UNAVAILABLE and its own sentence, not a set -u crash (PR #2185 review)', () => {
    const env: NodeJS.ProcessEnv = { ...process.env, LANDFALL_EDGE_APP_ROOT: root };
    delete env.LANDFALL_EDGE_NODE;
    const out = spawnSync('bash', [SHIM, 'acp'], { encoding: 'utf8', env });
    expect(out.status).toBe(69);
    expect(out.stderr).toContain('LANDFALL_EDGE_NODE is not');
    expect(out.stderr).not.toMatch(/unbound variable/);
  });

  it('a missing entry fails with EX_UNAVAILABLE rather than hanging', () => {
    const out = spawnSync('bash', [SHIM, 'acp'], {
      encoding: 'utf8',
      env: { ...process.env, LANDFALL_EDGE_APP_ROOT: join(root, 'nope'), LANDFALL_EDGE_NODE: process.execPath },
    });
    expect(out.status).toBe(69);
    expect(out.stderr).toContain('is missing');
  });
});
