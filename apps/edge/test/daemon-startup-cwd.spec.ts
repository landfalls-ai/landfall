// daemon-startup-cwd.spec.ts — the packaged-process cwd fix (found live
// 2026-09-11, chasing "I clicked Install on Claude Code, nothing happened").
//
// ⚠️ WHY SOURCE INSPECTION, NOT EXECUTION. The fix is gated on
// `ELECTRON_RUN_AS_NODE === '1'` (daemon) / `app.isPackaged` (panel) —
// neither is true in Jest, by design (see `daemon/main.ts`'s own comment on
// why: dev's `nx run edge:serve` already has a meaningful cwd and must never
// have it silently overwritten by a test run inheriting an env var). Actually
// exercising the gated branch would mean forking a real subprocess or
// launching a real Electron instance; asserting it IS wired, on the source,
// is the same shape `panel-surface.spec.ts` already uses for the imperative
// calls in `createPanel` for exactly the same reason.
//
// ⚠️ BOTH FILES, IN ONE TEST FILE, ON PURPOSE. This is a cross-process pair,
// not two independent fixes: `workspaceKey()` (`daemon/ipc/socket-path.ts`)
// hashes `process.cwd()` into the socket path, and BOTH the daemon and the
// panel call it with no override — so if only one side's cwd were fixed,
// they would compute two different sockets and stop being able to talk to
// each other at all. Keeping both assertions in one file means a change that
// silently drops one side's fix fails a test sitting right next to the one
// still passing, not in some unrelated file nobody thinks to check.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const daemonMain = readFileSync(join(__dirname, '..', 'src', 'daemon', 'main.ts'), 'utf8');
const panelMain = readFileSync(join(__dirname, '..', 'src', 'panel', 'main.ts'), 'utf8');

describe('the daemon chdirs to the real home directory on a packaged launch', () => {
  it('gates the chdir on ELECTRON_RUN_AS_NODE, never on NODE_ENV alone', () => {
    // NODE_ENV !== 'test' alone would ALSO fire during `nx run edge:serve`
    // (dev is not NODE_ENV=test either), silently discarding dev's own
    // meaningful cwd (`apps/edge`, that target's own `cwd` option).
    const guardIndex = daemonMain.indexOf("process.env.ELECTRON_RUN_AS_NODE === '1'");
    expect(guardIndex).toBeGreaterThan(-1);
    expect(daemonMain.slice(guardIndex, guardIndex + 200)).toContain("NODE_ENV !== 'test'");
  });

  it('chdirs to homedir(), not to a hardcoded or workspace-relative path', () => {
    expect(daemonMain).toContain('process.chdir(homedir())');
  });

  it('swallows a chdir failure rather than throwing — must not block daemon startup', () => {
    const chdirCall = daemonMain.indexOf('process.chdir(homedir())');
    const surrounding = daemonMain.slice(chdirCall - 20, chdirCall + 300);
    expect(surrounding).toContain('try {');
    expect(surrounding).toContain('catch (error)');
  });
});

describe('the panel chdirs to the SAME directory, or the two processes cannot find one socket', () => {
  it('gates the chdir on app.isPackaged, never running it in dev', () => {
    const body = panelMain.slice(panelMain.indexOf('export function bootstrapPanel'));
    const chdirCall = body.indexOf('process.chdir(homedir())');
    expect(chdirCall).toBeGreaterThan(-1);
    expect(body.slice(0, chdirCall)).toContain('if (app.isPackaged)');
  });

  it('chdirs to homedir() before registerRpcBridge computes a socket path from it', () => {
    const bootstrapBody = panelMain.slice(panelMain.indexOf('export function bootstrapPanel'));
    const chdirIndex = bootstrapBody.indexOf('process.chdir(homedir())');
    // The literal CALL, semicolon included — distinct from this fix's own
    // explanatory comment a few lines above it, which also names
    // `registerRpcBridge()` in prose and would otherwise match first.
    const registerIndex = bootstrapBody.indexOf('registerRpcBridge();');
    expect(chdirIndex).toBeGreaterThan(-1);
    expect(registerIndex).toBeGreaterThan(-1);
    expect(chdirIndex).toBeLessThan(registerIndex);
  });

  it('swallows a chdir failure rather than blocking the panel from opening', () => {
    const chdirCall = panelMain.indexOf('process.chdir(homedir())');
    const surrounding = panelMain.slice(chdirCall - 20, chdirCall + 200);
    expect(surrounding).toContain('try {');
    expect(surrounding).toContain('catch {');
  });
});
