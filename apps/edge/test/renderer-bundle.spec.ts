// renderer-bundle.spec.ts — the built renderer carries no socket client
// (specs/20260914-090029-edge-desktop-parity, T050; transport-seam §7).
//
// Asserted on the BUILT bundle, not on source: `useLiveRoom` reaches
// `socket.io-client` only through a dynamic `import()` in
// `socketIoRealtime.ts`, and a bundler that inlined that chunk into the entry
// would put the client back into the Edge renderer without any source line
// changing. So the renderer is built here, into a temp dir, with the same
// Vite config the packaged app uses, and its output is searched.
//
// Slow (a real Vite build, ~10 s) and deliberately so; there is no faster
// honest form of this check.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CONFIG = join(__dirname, '..', 'electron.vite.config.ts');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe('the built renderer bundle (transport-seam §7)', () => {
  let outDir: string;

  beforeAll(() => {
    outDir = mkdtempSync(join(tmpdir(), 'edge-renderer-'));
    // `electron-vite`'s config is `{ main, preload, renderer }`; the renderer
    // half is an ordinary Vite config. Built in a CHILD PROCESS: Vite is
    // ESM-only and this spec runs under ts-jest's CommonJS, so the build is
    // driven by a small ESM script rather than imported here.
    const script = `
      import { build, loadConfigFromFile } from 'vite';
      const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, ${JSON.stringify(CONFIG)});
      const renderer = loaded?.config?.renderer;
      if (!renderer) throw new Error('electron.vite.config.ts has no renderer section');
      await build({
        ...renderer,
        configFile: false,
        logLevel: 'silent',
        build: { ...(renderer.build ?? {}), outDir: ${JSON.stringify(outDir)}, emptyOutDir: true, minify: false, sourcemap: false },
      });
    `;
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: join(__dirname, '..'),
      stdio: ['ignore', 'ignore', 'inherit'],
      timeout: 170_000,
    });
  }, 180_000);

  afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true });
  });

  it('contains no socket.io client and no WebSocket transport', () => {
    const files = walk(outDir).filter((f) => f.endsWith('.js'));
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      // Identifiers unique to socket.io-client / engine.io-client's build.
      if (/engine\.io-client|socket\.io-client|EIO=|"transports":\s*\["websocket"\]|new WebSocket\(/.test(source)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('carries no fetch to a real origin: the sentinel is the only origin named', () => {
    const files = walk(outDir).filter((f) => f.endsWith('.js'));
    const joined = files.map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(joined).toContain('landfall-edge.invalid');
    expect(joined).not.toMatch(/https:\/\/api\.landfalls\.ai/);
  });
});
