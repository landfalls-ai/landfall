// dev-service-login.module.spec.ts — the default-OFF guarantee (issue #306).
//
// This feature adds a passwordless authentication-bypass endpoint, so
// "default-off" is the safe initial posture, not a convention: when
// DEV_SERVICE_LOGIN_ENABLED is not exactly 'true', or when NODE_ENV is
// 'production', the module registers NO controller — the route does not
// exist at all (404), not a runtime rejection from a guard that could be
// misconfigured.
import { DevServiceLoginModule } from './dev-service-login.module';

describe('DevServiceLoginModule.register() — default OFF (issue #306)', () => {
  const originalEnabled = process.env.DEV_SERVICE_LOGIN_ENABLED;
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalEnabled === undefined) {
      delete process.env.DEV_SERVICE_LOGIN_ENABLED;
    } else {
      process.env.DEV_SERVICE_LOGIN_ENABLED = originalEnabled;
    }
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('mounts NOTHING when DEV_SERVICE_LOGIN_ENABLED is unset', () => {
    delete process.env.DEV_SERVICE_LOGIN_ENABLED;
    process.env.NODE_ENV = 'test';
    const module = DevServiceLoginModule.register();
    expect(module.controllers).toEqual([]);
    expect(module.providers).toEqual([]);
    expect(module.imports).toEqual([]);
  });

  it.each(['false', 'FALSE', '0', 'yes', 'True', ''])(
    'mounts nothing for DEV_SERVICE_LOGIN_ENABLED=%p — only the exact string \'true\' enables it',
    (value) => {
      process.env.DEV_SERVICE_LOGIN_ENABLED = value;
      process.env.NODE_ENV = 'test';
      const module = DevServiceLoginModule.register();
      expect(module.controllers).toEqual([]);
      expect(module.providers).toEqual([]);
    },
  );

  it('mounts NOTHING when NODE_ENV=production, even if the flag is on', () => {
    process.env.DEV_SERVICE_LOGIN_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    const module = DevServiceLoginModule.register();
    expect(module.controllers).toEqual([]);
    expect(module.providers).toEqual([]);
    expect(module.imports).toEqual([]);
  });

  it('mounts the controller and providers when enabled outside production', () => {
    process.env.DEV_SERVICE_LOGIN_ENABLED = 'true';
    process.env.NODE_ENV = 'test';
    const module = DevServiceLoginModule.register();
    expect(module.controllers).toHaveLength(1);
    expect(module.providers).toHaveLength(1);
    expect(module.imports).toHaveLength(1);
  });
});
