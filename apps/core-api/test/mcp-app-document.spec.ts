// The MCP App document is a GENERATED artifact (feature 20260921-160000): core-api
// cannot compile TSX and its build copies no assets, so the page arrives as a
// checked-in module built from `libs/warroom-ui`'s own renderers.
//
// This asserts the properties the feature actually promises. It deliberately does NOT
// re-run the bundler: that would make a unit suite depend on Vite and a populated
// workspace, and the generator already fails the build on each of these. What this
// catches is a hand-edited or stale artifact reaching a commit.
//
// What it CANNOT catch is stated plainly in verification.md: no test in this
// repository can tell whether a real host renders the frame.
import { MCP_APP_CANVAS_HTML, MCP_APP_CANVAS_KB } from '../src/mcp-gateway/mcp-app-canvas.generated';
import { MCP_APP_INCIDENTS_HTML, MCP_APP_INCIDENTS_KB } from '../src/mcp-gateway/mcp-app-incidents.generated';
import { MCP_APP_ROOM_HTML, MCP_APP_ROOM_KB } from '../src/mcp-gateway/mcp-app-room.generated';

// One document per frame since specs/20261008-150000-edge-components (FR-10). Every
// promise below holds for each of them, so each is checked the same way.
describe.each([
  ['canvas', MCP_APP_CANVAS_HTML, MCP_APP_CANVAS_KB],
  ['incidents', MCP_APP_INCIDENTS_HTML, MCP_APP_INCIDENTS_KB],
  ['room', MCP_APP_ROOM_HTML, MCP_APP_ROOM_KB],
] as const)('the MCP App document for %s', (_frame, MCP_APP_HTML, MCP_APP_KB) => {
  it('is one self-contained HTML document', () => {
    expect(MCP_APP_HTML.startsWith('<!doctype html>')).toBe(true);
    expect(MCP_APP_HTML).toContain('<div id="root"></div>');
    expect(MCP_APP_HTML).toContain('<style>');
    expect(MCP_APP_HTML).toContain('<script type="module">');
  });

  it('names no external origin (FR-002 / SC-003)', () => {
    // The guarantee that lets the host's most restrictive default policy apply, so the
    // resource never has to ask for an allowance.
    expect(MCP_APP_HTML).not.toMatch(/\ssrc\s*=\s*["']https?:/i);
    expect(MCP_APP_HTML).not.toMatch(/\shref\s*=\s*["']https?:/i);
    expect(MCP_APP_HTML).not.toMatch(/@import\s+url\(\s*["']?https?:/i);
  });

  it('makes no network request of its own (FR-005)', () => {
    // `fetch` was in here once: Vite's module-preload polyfill calls it, and with one
    // inlined chunk there was nothing to preload. The build-time assertion caught it,
    // which is the reason that assertion exists at two layers rather than one.
    expect(MCP_APP_HTML).not.toMatch(/\bfetch\s*\(/);
    expect(MCP_APP_HTML).not.toMatch(/\bXMLHttpRequest\b/);
    expect(MCP_APP_HTML).not.toMatch(/\bnew\s+WebSocket\b/);
    expect(MCP_APP_HTML).not.toMatch(/\bnew\s+EventSource\b/);
  });

  it('stays within its size bound (SC-004)', () => {
    const actualKb = Math.ceil(Buffer.byteLength(MCP_APP_HTML, 'utf8') / 1024);
    // 450 KB since specs/20261018-ui-overhaul (the shared overlay layer); SC-004 records why.
    expect(actualKb).toBeLessThanOrEqual(450);
    // The recorded number and the file agree, so a hand-edit shows up here.
    expect(actualKb).toBe(MCP_APP_KB);
  });

  it('is a real build rather than a placeholder', () => {
    expect(MCP_APP_HTML.length).toBeGreaterThan(50_000);
  });
});
