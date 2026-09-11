// shell-path.spec.ts — `resolveLoginShellPath`, found live 2026-09-11.
//
// A separate file from `us5-discovery.spec.ts` for the same reason
// `shell-path.ts` is a separate file from `discover.ts`: this function
// spawns a process, on purpose, and `us5-discovery.spec.ts` (specifically
// "is read-only in source: no write, no spawn, no socket") asserts that
// `discover.ts` never does. Keeping the tests apart mirrors the module
// boundary the invariant depends on.
import { resolveLoginShellPath } from '../src/daemon/harness/shell-path';

describe('resolveLoginShellPath — asking the shell rather than guessing prefixes', () => {
  it("returns the fake shell's PATH on success", () => {
    const fakeExec = () => '/opt/homebrew/bin:/usr/bin:/bin\n';
    expect(resolveLoginShellPath(fakeExec as never)).toBe('/opt/homebrew/bin:/usr/bin:/bin');
  });

  it('falls back to process.env.PATH when the shell throws (a broken or missing shell)', () => {
    const original = process.env.PATH;
    process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
    try {
      const throwingExec = () => {
        throw new Error('spawn ENOENT');
      };
      expect(resolveLoginShellPath(throwingExec as never)).toBe('/usr/bin:/bin:/usr/sbin:/sbin');
    } finally {
      process.env.PATH = original;
    }
  });

  it('falls back to process.env.PATH when the shell prints nothing', () => {
    const original = process.env.PATH;
    process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
    try {
      const emptyExec = () => '   \n';
      expect(resolveLoginShellPath(emptyExec as never)).toBe('/usr/bin:/bin:/usr/sbin:/sbin');
    } finally {
      process.env.PATH = original;
    }
  });

  it('asks for BOTH an interactive and a login shell — Homebrew and nvm favour different dotfiles', () => {
    let capturedArgs: readonly string[] = [];
    const fakeExec = (_file: string, args: readonly string[]) => {
      capturedArgs = args;
      return '/fake';
    };
    resolveLoginShellPath(fakeExec as never);
    expect(capturedArgs).toContain('-ilc');
  });

  it('bounds the shell call with a timeout, so a hung shell config cannot hold up daemon startup', () => {
    let capturedOptions: { timeout?: number } = {};
    const fakeExec = (_file: string, _args: readonly string[], options: { timeout?: number }) => {
      capturedOptions = options;
      return '/fake';
    };
    resolveLoginShellPath(fakeExec as never);
    expect(capturedOptions.timeout).toBeGreaterThan(0);
  });
});
