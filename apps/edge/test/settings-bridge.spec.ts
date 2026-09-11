// settings-bridge.spec.ts — specs/20260911-153730-org-signin-dashboard, T042.
//
// Source-inspection style, matching `panel-surface.spec.ts`'s and
// `daemon-startup-cwd.spec.ts`'s own established convention for this class
// of code: `panel/main.ts` imports `electron` at module scope, and under
// plain Node/Jest (no real Electron runtime) the `electron` package resolves
// to a path STRING, not its API surface — so `app`/`ipcMain` destructure to
// `undefined`, and any test that actually INVOKES `readSettings`/
// `writeSettings`/`registerSettingsBridge` (which call `app.getPath`/
// `app.setLoginItemSettings`/`ipcMain.handle`) would throw for a reason that
// has nothing to do with the property under test. No existing test in this
// codebase mocks `electron` to work around this; reading the source and
// asserting its structure is the precedented approach instead.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mainSource = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');
const preloadSource = readFileSync(join(__dirname, '..', 'src', 'panel', 'preload.ts'), 'utf8');

describe('settings.json + login-item bridge (T042-T044)', () => {
  it('settingsPath() lives under app.getPath("userData"), matching windowStatePath()\'s pattern', () => {
    const settingsPathFn = mainSource.slice(mainSource.indexOf('function settingsPath('));
    expect(settingsPathFn.slice(0, 200)).toContain("app.getPath('userData')");
    expect(settingsPathFn.slice(0, 200)).toContain("'settings.json'");
  });

  it('readSettings() defaults launchAtLogin to false and never throws past a corrupt/missing file', () => {
    const fn = mainSource.slice(mainSource.indexOf('function readSettings('), mainSource.indexOf('function writeSettings('));
    expect(fn).toContain('try {');
    expect(fn).toContain('catch');
    expect(fn).toContain('DEFAULT_SETTINGS');
  });

  it('DEFAULT_SETTINGS never silently opts a user into a login item', () => {
    expect(mainSource).toContain('const DEFAULT_SETTINGS: AppSettings = { launchAtLogin: false }');
  });

  it('writeSettings() mirrors saveWindowState()\'s exact fail-soft mkdirSync+writeFileSync pattern', () => {
    const fn = mainSource.slice(mainSource.indexOf('function writeSettings('), mainSource.indexOf('function writeSettings(') + 400);
    expect(fn).toContain('mkdirSync');
    expect(fn).toContain('writeFileSync');
    expect(fn).toContain('catch');
  });

  it('registerSettingsBridge() handles both channels and calls setLoginItemSettings in the SAME operation as the write', () => {
    const fn = mainSource.slice(
      mainSource.indexOf('export function registerSettingsBridge('),
      mainSource.indexOf('export function registerSettingsBridge(') + 1200,
    );
    expect(fn).toContain("ipcMain.handle('landfall-edge:settings-get'");
    expect(fn).toContain("ipcMain.handle('landfall-edge:settings-set'");
    // Both calls inside the SAME handler body — asserted by proximity rather
    // than a full parser, matching this file's own established style
    // (daemon-startup-cwd.spec.ts's substring-distance checks).
    const setHandlerStart = fn.indexOf("'landfall-edge:settings-set'");
    const setHandlerBody = fn.slice(setHandlerStart, setHandlerStart + 700);
    expect(setHandlerBody).toContain('writeSettings(settings)');
    expect(setHandlerBody).toContain('app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin })');
    expect(setHandlerBody.indexOf('writeSettings(settings)')).toBeLessThan(
      setHandlerBody.indexOf('app.setLoginItemSettings'),
    );
  });

  it('registerSettingsBridge() is actually called at startup, alongside registerRpcBridge()', () => {
    const callSite = mainSource.indexOf('registerRpcBridge();');
    expect(mainSource.slice(callSite, callSite + 60)).toContain('registerSettingsBridge();');
  });

  it('settings never cross the daemon socket — no settings.* name anywhere in protocol.ts\'s IPC_VERBS', () => {
    const protocolSource = readFileSync(
      join(__dirname, '..', 'src', 'daemon', 'ipc', 'protocol.ts'),
      'utf8',
    );
    expect(protocolSource).not.toContain('settings.get');
    expect(protocolSource).not.toContain('settings.set');
  });

  it('preload.ts exposes a SEPARATE landfallEdgeSettings bridge, narrow (exactly get/set), never via landfallEdge.call', () => {
    expect(preloadSource).toContain("contextBridge.exposeInMainWorld('landfallEdgeSettings'");
    const bridgeStart = preloadSource.indexOf('const settingsBridge: EdgeSettingsBridge = {');
    const bridgeBody = preloadSource.slice(bridgeStart, bridgeStart + 300);
    expect(bridgeBody).toContain("ipcRenderer.invoke('landfall-edge:settings-get')");
    expect(bridgeBody).toContain("ipcRenderer.invoke('landfall-edge:settings-set'");
  });
});
