// bundle-layout.spec.ts — every entry a third party runs outside the asar
// ships with the chunks it requires (specs/20260914-090029-edge-desktop-
// parity, T094; found live 2026-09-14).
//
// electron-vite splits code shared between its main-process entries into
// sibling chunks. `uninstall.js`, `acp-agent.js` and `mcp-serve.js` are run
// from `Contents/Resources` by the shim, the postinstall symlink and the
// Settings removal — and, copied as single files, each threw `Cannot find
// module './reverse-….js'` on its first run. The fix is to ship `dist/main`
// whole as `Resources/main/`; this spec pins every address to it.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const EDGE = join(__dirname, '..');
const read = (rel: string): string => readFileSync(join(EDGE, rel), 'utf8');

describe('the shipped entry scripts and their chunks', () => {
  it('electron-builder ships dist/main whole as Resources/main, never a single entry file', () => {
    const builder = read('electron-builder.yml');
    expect(builder).toMatch(/- from: dist\/main\n\s+to: main\n/);
    expect(builder).not.toMatch(/from: dist\/main\/[\w-]+\.js/);
  });

  it('the shim, the postinstall symlink and the Settings removal all address Resources/main', () => {
    expect(read('build/landfall-edge.sh')).toContain('ENTRY_DIR="${APP_ROOT}/Contents/Resources/main"');
    expect(read('build/scripts/postinstall')).toContain('UNINSTALL_TARGET="${APP}/Contents/Resources/main/uninstall.js"');
    expect(read('src/panel/main.ts')).toContain("join(process.resourcesPath, 'main', 'uninstall.js')");
  });

  it('the three runtime packages the out-of-asar entries need are bundled, not externalized', () => {
    const vite = read('electron.vite.config.ts');
    for (const pkg of ['@agentclientprotocol/sdk', '@modelcontextprotocol/sdk', 'socket.io-client', 'electron-updater']) {
      expect(vite).toContain(`'${pkg}',`);
    }
  });

  it('in a built tree, no shipped entry requires a package by bare name (only electron, node builtins and its own chunks)', () => {
    const dist = join(EDGE, 'dist', 'main');
    if (!existsSync(dist)) return;
    for (const entry of readdirSync(dist).filter((f) => f.endsWith('.js'))) {
      const js = readFileSync(join(dist, entry), 'utf8');
      // Not inside a string: ajv keeps `'require("ajv/dist/runtime/…")'` as
      // CODE-GENERATION text for its standalone mode, which nothing here runs.
      for (const m of js.matchAll(/(^|[^'`])require\("([^"]+)"\)/g)) {
        // `./buzz-host` is the daemon's lazy sibling entry (T009), extension-less.
        expect(m[2]).toMatch(/^(electron|node:[a-z_]+|[a-z_]+|\.\/[\w.-]+(\.js)?)$/);
      }
    }
  });

  it('in a built tree, every relative require of a shipped entry resolves beside it', () => {
    const dist = join(EDGE, 'dist', 'main');
    if (!existsSync(dist)) return; // `nx run edge:build` has not run here.
    const files = new Set(readdirSync(dist));
    for (const entry of ['uninstall.js', 'acp-agent.js', 'mcp-serve.js', 'hook-bridge.js', 'daemon.js', 'index.js']) {
      const js = readFileSync(join(dist, entry), 'utf8');
      for (const m of js.matchAll(/require\("\.\/([^"]+)"\)/g)) {
        expect(files.has(m[1]!)).toBe(true);
      }
    }
  });
});
