// panel-surface.spec.ts — Landfall Edge T025.
//
// Two things are asserted here, and both are the kind that a code review notices
// once and a test notices forever:
//
//   1. THE WINDOW IS A NORMAL, NATIVELY-FRAMED, ACTIVATING WINDOW (CORRECTION,
//      2026-09-11, operator directive). T004's spike (`test/spikes/
//      panel-nonactivating/RESULT.md`, PASS 4/4 on macOS 26.6.2 / Electron 44)
//      measured that `type: 'panel', frame: false` does NOT steal focus from a
//      terminal on `show()`; that property is genuinely gone now, on purpose —
//      the operator was told exactly that tradeoff and chose real traffic
//      lights (draggable title bar, minimize, a close that hides rather than
//      destroys — see `main.ts`'s own header note) over it anyway. This test
//      used to fail on a `type: 'panel'` regression; it now fails on a
//      regression back TO one, which is the same protection pointed the other
//      way — what changed is which value is the deliberate one.
//
//   2. THE PRELOAD BRIDGE EXPOSES NARROW, NAMED VERBS AND NOTHING ELSE. The
//      renderer displays teammate text, agent output and artifact names — all
//      untrusted. A generic `ipcRenderer` passthrough would make every
//      prompt-injection payload a code-execution payload.
//
// The preload half is checked by READING THE SOURCE rather than importing it:
// `preload.ts` calls `contextBridge.exposeInMainWorld` at module scope, which
// only exists inside a real Electron renderer. Importing it here would fail for
// a reason that has nothing to do with the property under test.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DEFAULT_WINDOW_HEIGHT, DEFAULT_WINDOW_WIDTH, panelWindowOptions } from '../src/panel/main';
import { READ_VERBS, WRITE_VERBS, FORBIDDEN_VERBS, TOOL_VERBS, ORG_VERBS, PROXY_VERBS } from '../src/daemon/ipc/protocol';

const BOUNDS = { x: 200, y: 100, width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT };

describe('the panel window (T004 reversed 2026-09-11, operator directive)', () => {
  const options = panelWindowOptions(BOUNDS);

  it('is a normal, natively-framed window — real traffic lights, chosen over T004\'s no-focus-steal guarantee', () => {
    // `type: 'panel'` is gone (that was NSWindowStyleMaskNonactivatingPanel);
    // `frame: true` is what gives the window its close/minimize/zoom buttons
    // and a real, draggable title bar.
    expect(options.type).toBeUndefined();
    expect(options.frame).toBe(true);
  });

  it('now appears in the Dock and the app switcher, like a regular application (second reversal)', () => {
    // Also chosen deliberately: T004's `app.dock.hide()` + `skipTaskbar: true`
    // made Edge an accessory app with no Dock tile. That guarantee is gone
    // the same way the frame one is — `skipTaskbar` is never set, and
    // `main.ts` no longer calls `app.dock?.hide()` at all.
    expect(options.skipTaskbar).not.toBe(true);
    const source = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
    expect(source).not.toContain('app.dock?.hide()');
  });

  it('is NOT pinned always-on-top or forced onto every Space — a regular window has neither', () => {
    // T004 claim 1 (float over full-screen apps, join every Space) doesn't
    // apply to a Dock-visible regular window either: you Cmd+Tab or click the
    // Dock icon, the same as any other application.
    const source = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
    const createPanelBody = source.slice(
      source.indexOf('function createPanel'),
      source.indexOf('function createPanel') + 1200,
    );
    expect(createPanelBody).not.toContain('setAlwaysOnTop');
    expect(createPanelBody).not.toContain('setVisibleOnAllWorkspaces');
  });

  it('opens at a regular app default size, not a narrow column', () => {
    // ~1024-1280px range this session's research found mature Electron apps
    // converge on for a primary window — see main.ts's own header note.
    expect(DEFAULT_WINDOW_WIDTH).toBeGreaterThanOrEqual(1024);
    expect(DEFAULT_WINDOW_HEIGHT).toBeGreaterThanOrEqual(700);
  });

  it('remembers its size and position across launches, like a regular window', () => {
    // Persisted state is what makes "opens at a default size" a FIRST-run
    // property rather than every-run — asserted on the source since the
    // read/write/debounce logic is imperative, not a constructor option.
    const source = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
    expect(source).toContain('loadWindowState');
    expect(source).toContain('saveWindowState');
    expect(source).toContain("win.on('resize'");
    expect(source).toContain("win.on('move'");
  });

  it('hides rather than destroys on the native close button, so closing stays a UI gesture', () => {
    // FR-040/SC-012 still hold: closing the panel must not read as "stop
    // guarding my agent." `createPanel`'s `close` handler `preventDefault`s
    // and hides instead — asserted on the source since it's an imperative
    // listener, not a constructor option.
    const source = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
    const createPanelBody = source.slice(source.indexOf('function createPanel'));
    expect(createPanelBody).toContain("win.on('close'");
    expect(createPanelBody).toContain('event.preventDefault()');
    expect(createPanelBody).toContain('win.hide()');
  });

  it('starts hidden, so nothing is drawn before there is something to show', () => {
    expect(options.show).toBe(false);
  });

  it('runs the renderer sandboxed with no Node integration', () => {
    // The renderer displays untrusted incident content. Node integration there
    // would make a teammate's chat message a code-execution vector.
    expect(options.webPreferences?.nodeIntegration).toBe(false);
    expect(options.webPreferences?.contextIsolation).toBe(true);
    expect(options.webPreferences?.sandbox).toBe(true);
    expect(options.webPreferences?.preload).toContain('preload');
  });

  it('opens links externally rather than navigating the panel', () => {
    // A panel that can be navigated is a panel a teammate's pasted URL can
    // navigate somewhere else.
    const source = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
    expect(source).toContain('setWindowOpenHandler');
    expect(source).toContain("action: 'deny'");
  });

  it('does NOT quit the app — or the daemon — when the window closes', () => {
    // Closing the panel is a UI gesture. Capture, the mirror and any live ACP
    // pipe must survive it, which is what T026 proves across the real boundary.
    const source = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
    const handler = source.slice(source.indexOf("app.on('window-all-closed'"));
    expect(handler).not.toContain('app.quit()');
  });

  it('refuses to host the daemon in a PACKAGED build', () => {
    // The dev convenience must never reach production: a daemon inside the
    // panel cannot survive a panel crash, which is the whole of FR-040/SC-012.
    const source = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
    expect(source).toContain('app.isPackaged');
    expect(source).toContain('must never run in a packaged build');
  });
});

describe('the preload bridge', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'panel', 'preload.ts'), 'utf8');

  it('exposes exactly one named object, not ipcRenderer', () => {
    expect(source).toContain("contextBridge.exposeInMainWorld('landfallEdge'");
    // The failure this guards: `exposeInMainWorld('ipc', ipcRenderer)`, which
    // hands the renderer every channel in the app.
    expect(source).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer\s*\)/);
  });

  it('checks the verb against a CLOSED list before forwarding it', () => {
    // Defence in depth, and cheap when the list is a constant: the renderer is
    // the layer most likely to be handed a crafted string.
    expect(source).toContain('ALLOWED.has(verb)');
    expect(source).toContain('unknown Landfall Edge verb');
  });

  it('reuses the daemon own verb constants rather than re-listing them', () => {
    // Two lists of verbs is two lists to drift, and the drift would show up as
    // a panel affordance the daemon refuses.
    expect(source).toContain("from '../daemon/ipc/protocol'");
    expect(source).toContain('READ_VERBS');
    expect(source).toContain('WRITE_VERBS');
  });

  it('admits none of the tool verbs: the panel is not the MCP tool server (20260906-204144-data-source-sdk)', () => {
    // `search`, `contribute`, `signals.catalog` and `signals.query` are called
    // by `landfall-edge mcp-serve` on the agent's behalf. The panel's bridge
    // builds its allow-list from READ + WRITE + LIFECYCLE + ORG + PROXY only
    // (specs/20260911-153730-org-signin-dashboard added ORG_VERBS — panel-
    // callable, unlike TOOL_VERBS; specs/20260914-090029-edge-desktop-parity
    // added PROXY_VERBS, the `api.request` proxy), so a renderer cannot list
    // or query telemetry through it.
    const panelMain = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
    expect(panelMain).toMatch(
      /\[\.\.\.READ_VERBS, \.\.\.WRITE_VERBS, \.\.\.LIFECYCLE_VERBS, \.\.\.ORG_VERBS, \.\.\.PROXY_VERBS\]/,
    );
    expect(panelMain).not.toContain('TOOL_VERBS');
    for (const verb of TOOL_VERBS) {
      expect(READ_VERBS as readonly string[]).not.toContain(verb);
      expect(WRITE_VERBS as readonly string[]).not.toContain(verb);
    }
  });

  it('exposes NO verb that returns a credential, runs a command, or writes config', () => {
    const surface = [...READ_VERBS, ...WRITE_VERBS, ...ORG_VERBS, ...PROXY_VERBS];
    for (const forbidden of FORBIDDEN_VERBS) {
      expect(surface).not.toContain(forbidden);
      // And no bridge method by that name either.
      expect(source).not.toMatch(new RegExp(`\\b${forbidden}\\s*\\(`));
    }
  });

  it('admits ORG_VERBS — org sign-in is panel-callable, unlike the tool verbs (specs/20260911-153730-org-signin-dashboard)', () => {
    const panelMain = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
    expect(panelMain).toContain('ORG_VERBS');
    for (const verb of ORG_VERBS) {
      // Not a read (org data goes over the network) and not a write (no
      // idempotency-keyed spool enqueue for a session verb) — its own
      // category, same reasoning TOOL_VERBS' own test applies.
      expect(READ_VERBS as readonly string[]).not.toContain(verb);
      expect(WRITE_VERBS as readonly string[]).not.toContain(verb);
    }
  });

  it('exposes the navigation bridge with exactly onNavigate and report (specs/20260914-090029-edge-desktop-parity, T052)', () => {
    expect(source).toContain("contextBridge.exposeInMainWorld('landfallEdgeNav'");
    const block = source.slice(source.indexOf('const navBridge'), source.indexOf("exposeInMainWorld('landfallEdgeNav'"));
    const methods = [...block.matchAll(/^  ([a-zA-Z]+)\(/gm)].map((m) => m[1]);
    expect(methods).toEqual(['onNavigate', 'report']);
    // Two channels, both main-process-only: nothing here names the daemon's socket.
    expect(block).toContain("'landfall-edge:navigate'");
    expect(block).toContain("'landfall-edge:page'");
    expect(block).not.toContain('landfall-edge:rpc');
    // The report is coerced field by field: no object the renderer built is
    // forwarded as-is.
    expect(block).toContain('page: String(report.page)');
  });

  it('never exposes require, process or a module loader to the renderer', () => {
    for (const leak of ['exposeInMainWorld(\'require\'', 'window.require', 'process.binding']) {
      expect(source).not.toContain(leak);
    }
  });
});
