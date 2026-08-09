// dev-service-login.module.spec.ts — the default-OFF guarantee (issue #306),
// plus issue #943's DEPLOY_ENV/NODE_ENV invariant.
//
// This feature adds a passwordless authentication-bypass endpoint, so
// "default-off" is the safe initial posture, not a convention: when
// DEV_SERVICE_LOGIN_ENABLED is not exactly 'true', or the deploy is "real
// production", the module registers NO controller — the route does not
// exist at all (404), not a runtime rejection from a guard that could be
// misconfigured.
//
// "Real production" is decided by DEPLOY_ENV (Terraform's own dev/prod
// tier) when it is set, falling back to NODE_ENV when it is not (local dev,
// CI, unit tests — every non-AWS environment, none of which sets
// DEPLOY_ENV). Both AWS `dev` and AWS `prod` hardcode NODE_ENV=production,
// which is why NODE_ENV alone could never distinguish them (issue #943).
import { DevServiceLoginModule } from './dev-service-login.module';

describe('DevServiceLoginModule.register() — default OFF (issue #306, #943)', () => {
  const originalEnabled = process.env.DEV_SERVICE_LOGIN_ENABLED;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalDeployEnv = process.env.DEPLOY_ENV;

  afterEach(() => {
    if (originalEnabled === undefined) {
      delete process.env.DEV_SERVICE_LOGIN_ENABLED;
    } else {
      process.env.DEV_SERVICE_LOGIN_ENABLED = originalEnabled;
    }
    process.env.NODE_ENV = originalNodeEnv;
    if (originalDeployEnv === undefined) {
      delete process.env.DEPLOY_ENV;
    } else {
      process.env.DEPLOY_ENV = originalDeployEnv;
    }
  });

  it('mounts NOTHING when DEV_SERVICE_LOGIN_ENABLED is unset', () => {
    delete process.env.DEV_SERVICE_LOGIN_ENABLED;
    process.env.NODE_ENV = 'test';
    delete process.env.DEPLOY_ENV;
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
      delete process.env.DEPLOY_ENV;
      const module = DevServiceLoginModule.register();
      expect(module.controllers).toEqual([]);
      expect(module.providers).toEqual([]);
    },
  );

  it('mounts NOTHING when NODE_ENV=production and DEPLOY_ENV is unset, even if the flag is on', () => {
    // The non-AWS fallback path: nothing sets DEPLOY_ENV (local prod-mode build,
    // CI, etc.) so this must still fail closed on NODE_ENV alone.
    process.env.DEV_SERVICE_LOGIN_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    delete process.env.DEPLOY_ENV;
    const module = DevServiceLoginModule.register();
    expect(module.controllers).toEqual([]);
    expect(module.providers).toEqual([]);
    expect(module.imports).toEqual([]);
  });

  it('mounts NOTHING when DEPLOY_ENV=prod, even if NODE_ENV is not production and the flag is on', () => {
    process.env.DEV_SERVICE_LOGIN_ENABLED = 'true';
    process.env.NODE_ENV = 'test';
    process.env.DEPLOY_ENV = 'prod';
    const module = DevServiceLoginModule.register();
    expect(module.controllers).toEqual([]);
    expect(module.providers).toEqual([]);
    expect(module.imports).toEqual([]);
  });

  it('mounts the controller and providers when NODE_ENV=production but DEPLOY_ENV=dev (issue #943 — AWS dev)', () => {
    // This is the exact case that was broken: AWS dev sets NODE_ENV=production
    // unconditionally, so DEPLOY_ENV must be authoritative once it's set.
    process.env.DEV_SERVICE_LOGIN_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    process.env.DEPLOY_ENV = 'dev';
    const module = DevServiceLoginModule.register();
    expect(module.controllers).toHaveLength(1);
    expect(module.providers).toHaveLength(1);
    expect(module.imports).toHaveLength(1);
  });

  it('mounts the controller and providers when enabled outside production with no DEPLOY_ENV set', () => {
    process.env.DEV_SERVICE_LOGIN_ENABLED = 'true';
    process.env.NODE_ENV = 'test';
    delete process.env.DEPLOY_ENV;
    const module = DevServiceLoginModule.register();
    expect(module.controllers).toHaveLength(1);
    expect(module.providers).toHaveLength(1);
    expect(module.imports).toHaveLength(1);
  });
});
