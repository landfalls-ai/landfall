// selfmon.module.spec.ts — the default-OFF guarantee (T023).
//
// This feature adds a PUBLIC, incident-creating endpoint. "Default-off" is not a
// convention here, it is the emergency stop and the safe initial posture, so it
// gets its own test: when SELFMON_ENABLED is not exactly 'true', the module
// registers NO controller, so the route does not exist at all (404) — not a
// runtime 403 from a guard that could be misconfigured.
import { SelfMonitoringModule } from './selfmon.module';

describe('SelfMonitoringModule.register() — default OFF (research.md Decision 14)', () => {
  const original = process.env.SELFMON_ENABLED;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.SELFMON_ENABLED;
    } else {
      process.env.SELFMON_ENABLED = original;
    }
  });

  it('mounts NOTHING when SELFMON_ENABLED is unset', () => {
    delete process.env.SELFMON_ENABLED;
    const module = SelfMonitoringModule.register();
    expect(module.controllers).toEqual([]);
    expect(module.providers).toEqual([]);
    expect(module.imports).toEqual([]);
  });

  it.each(['false', 'FALSE', '0', 'yes', 'True', ''])(
    'mounts nothing for SELFMON_ENABLED=%p — only the exact string \'true\' enables it',
    (value) => {
      process.env.SELFMON_ENABLED = value;
      const module = SelfMonitoringModule.register();
      expect(module.controllers).toEqual([]);
      expect(module.providers).toEqual([]);
    },
  );

  it('mounts the controller and providers when SELFMON_ENABLED=true', () => {
    process.env.SELFMON_ENABLED = 'true';
    const module = SelfMonitoringModule.register();
    expect(module.controllers).toHaveLength(1);
    expect((module.providers ?? []).length).toBeGreaterThan(0);
    expect((module.imports ?? []).length).toBeGreaterThan(0);
  });
});
