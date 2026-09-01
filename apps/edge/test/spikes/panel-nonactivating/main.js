// T004 — throwaway spike: does Electron's `BrowserWindow({ type: 'panel',
// frame: false })` actually behave as NSWindowStyleMaskNonactivatingPanel on
// this machine's macOS?
//
// research.md R1 records that this was verified from DOCUMENTATION and upstream
// PRs, not from a running build, and that non-activating panel semantics have
// had real regressions (electron/electron#35815). plan.md's Phase-3 panel tasks
// are unsizable until it is verified against a real binary — hence a spike, run
// by hand, deleted or promoted afterwards.
//
// It is deliberately plain JavaScript with no build step and no test-runner
// integration: a spike that needs the app's toolchain to run is not a spike.
//
// THE THREE CLAIMS, each asserted behaviourally rather than by reading an API
// back to itself:
//
//   1. VISIBLE OVER A FULL-SCREEN APP — `setVisibleOnAllWorkspaces(true,
//      { visibleOnFullScreen: true })` + `setAlwaysOnTop(true, 'screen-saver')`
//      are accepted and read back true. (The screen-level composite itself
//      cannot be asserted headlessly; this is the strongest programmatic proxy,
//      and the visual half is the operator check printed at the end.)
//
//   2. FOCUS RETAINED BY THE HARNESS TERMINAL — the real one. The frontmost
//      macOS process is sampled via System Events BEFORE the window is shown
//      and again after `show()` and after `showInactive()`. A plain
//      BrowserWindow activates the app on `show()`; a genuine non-activating
//      panel does not. If the frontmost process name changes, the panel is NOT
//      non-activating on this OS, whatever the docs say.
//
//   3. NOTIFICATION WITHOUT ACTIVATION — a real Notification is delivered and
//      the frontmost process is sampled again.
//
// Usage:  pnpm --filter edge exec electron apps/edge/test/spikes/panel-nonactivating/main.js
// (Electron's binary postinstall is blocked repo-wide by pnpm.onlyBuiltDependencies,
//  so run `(cd apps/edge/node_modules/electron && node install.js)` once first —
//  see apps/edge/README.md. That block is deliberate: it keeps a ~200 MB download
//  off every CI install.)

const { app, BrowserWindow, Notification, screen } = require('electron');
const { execFileSync } = require('node:child_process');

const results = [];
const record = (claim, pass, detail) => {
  results.push({ claim, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${claim}\n      ${detail}`);
};

/** The name of the frontmost macOS process, via System Events. */
function frontmostApp() {
  try {
    return execFileSync(
      '/usr/bin/osascript',
      ['-e', 'tell application "System Events" to get name of first process whose frontmost is true'],
      { encoding: 'utf8', timeout: 10_000 },
    ).trim();
  } catch (err) {
    // Deliberately a distinct sentinel per call rather than a constant string:
    // if System Events is unreachable (a TCC automation prompt nobody answered,
    // say), two unavailable samples must NOT compare equal and let claim 2 pass
    // by accident. An inconclusive check has to read as a failure here.
    return `<unavailable#${Math.random().toString(36).slice(2)}: ${err.message.split('\n')[0]}>`;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  // Keep the app out of the Dock and out of the app switcher. An accessory app
  // is what a non-activating panel is FOR, and leaving it a regular app would
  // make claim 2 pass for the wrong reason.
  if (app.dock) app.dock.hide();

  const before = frontmostApp();
  console.log(`\nmacOS ${process.getSystemVersion()} | Electron ${process.versions.electron} | arch ${process.arch}`);
  console.log(`frontmost before: ${before}\n`);

  const { workArea } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    type: 'panel',
    frame: false,
    show: false,
    width: 360,
    height: 220,
    x: workArea.x + workArea.width - 400,
    y: workArea.y + 40,
    resizable: false,
    skipTaskbar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });

  await win.loadURL(
    'data:text/html,' +
      encodeURIComponent(
        '<body style="margin:0;font:13px -apple-system;background:#1c1c1e;color:#f2f2f7;' +
          'display:flex;align-items:center;justify-content:center;text-align:center">' +
          'Landfall Edge panel spike<br>(T004)</body>',
      ),
  );

  // ── Claim 1 ───────────────────────────────────────────────────────────────
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setAlwaysOnTop(true, 'screen-saver');
  record(
    '1. visible over a full-screen app (all-workspaces + screen-saver level accepted)',
    win.isVisibleOnAllWorkspaces() && win.isAlwaysOnTop(),
    `isVisibleOnAllWorkspaces=${win.isVisibleOnAllWorkspaces()} isAlwaysOnTop=${win.isAlwaysOnTop()}`,
  );

  // ── Claim 2 ───────────────────────────────────────────────────────────────
  // show() is the harsh case: a plain window activates the app here.
  win.show();
  await sleep(1200);
  const afterShow = frontmostApp();
  record(
    '2a. show() does not steal focus (non-activating panel semantics)',
    afterShow === before,
    `frontmost before=${before} afterShow=${afterShow} | window visible=${win.isVisible()} focused=${win.isFocused()}`,
  );

  win.hide();
  await sleep(300);
  win.showInactive();
  await sleep(1200);
  const afterShowInactive = frontmostApp();
  record(
    '2b. showInactive() does not steal focus',
    afterShowInactive === before && win.isVisible() && !win.isFocused(),
    `frontmost afterShowInactive=${afterShowInactive} | visible=${win.isVisible()} focused=${win.isFocused()}`,
  );

  // ── Claim 3 ───────────────────────────────────────────────────────────────
  // Split deliberately. The half that is a PANEL question — does posting a
  // notification yank the app to the front — is assertable from an unsigned dev
  // binary. The half that is a CODE-SIGNING question — does macOS accept the
  // notification at all — is not: an unsigned Electron run has no stable bundle
  // identity to register with Notification Center, so a non-delivery here says
  // nothing about the shipped, notarized app. Conflating them would produce a
  // red spike for a reason that has nothing to do with what T004 gates.
  let notificationDelivered = false;
  if (Notification.isSupported()) {
    const n = new Notification({
      title: 'Landfall Edge (spike)',
      body: 'Delivered without activating the app.',
      silent: true,
    });
    n.on('show', () => {
      notificationDelivered = true;
    });
    n.show();
    await sleep(1500);
  }
  const afterNotification = frontmostApp();
  record(
    '3a. posting a notification does not activate the app',
    afterNotification === before,
    `frontmost=${afterNotification} (expected ${before})`,
  );
  console.log(
    `INFO  3b. notification DELIVERY: supported=${Notification.isSupported()} delivered=${notificationDelivered}\n` +
      '      Not a pass/fail claim in this spike. An unsigned dev binary has no bundle identity for\n' +
      '      Notification Center, so delivery must be re-verified from the SIGNED, notarized bundle\n' +
      '      in Phase 7 (US5) — where it is a real acceptance check, not a spike artifact.',
  );

  console.log('\n--- OPERATOR CHECK (the half no assertion can make) ---');
  console.log('The panel should be visible in the top-right corner right now, above whatever');
  console.log('window is frontmost, WITHOUT that window having lost focus. Switch a full-screen');
  console.log('app to the front and confirm the panel is still drawn over it.');
  console.log('Leaving the window up for 15s, then exiting.\n');
  await sleep(15_000);

  const failed = results.filter((r) => !r.pass);
  console.log(`\n=== T004 SPIKE RESULT: ${failed.length === 0 ? 'PASS' : 'FAIL'} (${results.length - failed.length}/${results.length}) ===`);
  console.log(JSON.stringify({ platform: process.platform, macOS: process.getSystemVersion(), electron: process.versions.electron, results }, null, 2));
  app.exit(failed.length === 0 ? 0 : 1);
});
