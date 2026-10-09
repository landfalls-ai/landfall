// self-register.spec.ts — per-user LaunchAgent self-registration for a
// DMG-dragged install (found/added 2026-09-11; see self-register.ts's own
// header for why this exists at all).
import {
  perUserPlistPath,
  selfRegisterLaunchAgentIfNeeded,
  systemPlistPath,
  type SelfRegisterDeps,
} from '../src/panel/self-register';

const APP_PATH = '/Applications/Landfall Edge.app/Contents/MacOS/Landfall Edge';
const DAEMON_PATH = '/Applications/Landfall Edge.app/Contents/Resources/app.asar/dist/main/daemon.js';

describe('selfRegisterLaunchAgentIfNeeded', () => {
  it('registers when nothing already covers this machine', () => {
    let writtenPath: string | undefined;
    let writtenContent: string | undefined;
    let bootstrapArgs: readonly string[] | undefined;
    const deps: SelfRegisterDeps = {
      appExecutablePath: APP_PATH,
      daemonScriptPath: DAEMON_PATH,
      exists: (() => false) as SelfRegisterDeps['exists'],
      mkdir: (() => undefined) as SelfRegisterDeps['mkdir'],
      writeFile: ((path: string, content: string) => {
        writtenPath = path;
        writtenContent = content;
      }) as SelfRegisterDeps['writeFile'],
      execFn: ((_file: string, args: readonly string[]) => {
        bootstrapArgs = args;
        return '';
      }) as SelfRegisterDeps['execFn'],
      uid: 501,
    };

    selfRegisterLaunchAgentIfNeeded(deps);

    expect(writtenPath).toBe(perUserPlistPath());
    expect(writtenContent).toContain('ai.landfalls.edge');
    expect(writtenContent).toContain(APP_PATH);
    expect(writtenContent).toContain(DAEMON_PATH);
    expect(bootstrapArgs).toEqual(['bootstrap', 'gui/501', perUserPlistPath()]);
  });

  it('does nothing when the MDM/pkg system plist already exists — never fights an MDM install', () => {
    let wrote = false;
    selfRegisterLaunchAgentIfNeeded({
      appExecutablePath: APP_PATH,
      daemonScriptPath: DAEMON_PATH,
      exists: ((path: string) => path === systemPlistPath()) as SelfRegisterDeps['exists'],
      writeFile: (() => {
        wrote = true;
      }) as SelfRegisterDeps['writeFile'],
    });
    expect(wrote).toBe(false);
  });

  it('does nothing when it has already self-registered — never double-registers', () => {
    let wrote = false;
    selfRegisterLaunchAgentIfNeeded({
      appExecutablePath: APP_PATH,
      daemonScriptPath: DAEMON_PATH,
      exists: ((path: string) => path === perUserPlistPath()) as SelfRegisterDeps['exists'],
      writeFile: (() => {
        wrote = true;
      }) as SelfRegisterDeps['writeFile'],
    });
    expect(wrote).toBe(false);
  });

  it('swallows a write failure rather than throwing — must never block the panel opening', () => {
    expect(() =>
      selfRegisterLaunchAgentIfNeeded({
        appExecutablePath: APP_PATH,
        daemonScriptPath: DAEMON_PATH,
        exists: (() => false) as SelfRegisterDeps['exists'],
        writeFile: (() => {
          throw new Error('EROFS: read-only file system');
        }) as SelfRegisterDeps['writeFile'],
      }),
    ).not.toThrow();
  });

  it('swallows a launchctl failure rather than throwing — the plist is still written for next login', () => {
    let writtenPath: string | undefined;
    expect(() =>
      selfRegisterLaunchAgentIfNeeded({
        appExecutablePath: APP_PATH,
        daemonScriptPath: DAEMON_PATH,
        exists: (() => false) as SelfRegisterDeps['exists'],
        writeFile: ((path: string) => {
          writtenPath = path;
        }) as SelfRegisterDeps['writeFile'],
        execFn: (() => {
          throw new Error('launchctl: bootstrap failed');
        }) as SelfRegisterDeps['execFn'],
      }),
    ).not.toThrow();
    expect(writtenPath).toBe(perUserPlistPath());
  });

  it('sets RunAtLoad, a bounded KeepAlive, and the same ThrottleInterval as the MDM plist', () => {
    // Mirrors build/ai.landfalls.edge.plist's own values (see that file for
    // why each one is what it is) — this is the self-registered sibling, not
    // a second, independently-tuned agent.
    let writtenContent: string | undefined;
    selfRegisterLaunchAgentIfNeeded({
      appExecutablePath: APP_PATH,
      daemonScriptPath: DAEMON_PATH,
      exists: (() => false) as SelfRegisterDeps['exists'],
      writeFile: ((_path: string, content: string) => {
        writtenContent = content;
      }) as SelfRegisterDeps['writeFile'],
    });
    expect(writtenContent).toContain('<key>RunAtLoad</key>');
    expect(writtenContent).toContain('<key>SuccessfulExit</key>');
    expect(writtenContent).toContain('<false/>');
    expect(writtenContent).toContain('<integer>30</integer>');
  });
});
