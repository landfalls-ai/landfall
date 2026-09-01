// index.ts — the Electron main process's REAL entry point.
//
// This is deliberately a separate, tiny file from main.ts, not a
// `require.main === module` guard inside main.ts. That guard was tried first
// and is wrong for this process: Electron's own bootstrap loads the app's
// main script through its internal loader, so `require.main.filename` is
// always `"electron"`, never this file — `require.main === module` is
// unconditionally false in an Electron main process, no matter which file it
// guards. (Contrast `daemon/main.ts`, which runs under
// `ELECTRON_RUN_AS_NODE=1` as a plain Node process, where the same guard is
// correct — that's real Node semantics, not Electron's.)
//
// So the split is structural instead: `main.ts` stays a pure, side-effect-free
// module of exported functions that `test/panel-window-options.spec.ts` can
// import directly without starting an Electron app, and THIS file — never
// imported by a test, only ever executed as `electron.vite.config.ts`'s
// `main.build.lib.entry.index` — does the one thing an entry point exists to
// do: actually call bootstrapPanel().
import { app } from 'electron';

import { bootstrapPanel, startInProcessDaemonForDev } from './main';

bootstrapPanel();

if (!app.isPackaged) {
  // `nx serve edge` is documented as "one command" (see
  // startInProcessDaemonForDev's own header in main.ts) — that promise
  // depends on this actually being called in dev.
  void startInProcessDaemonForDev().catch((error: unknown) => {
    process.stderr.write(`[landfall-edge] dev daemon failed to start: ${String(error)}\n`);
  });
}
