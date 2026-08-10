// dev-service-login.module.ts — issue #306, DEFAULT-OFF and config-gated.
//
// This module adds a passwordless authentication-bypass endpoint, so — same
// convention as feature 040's `SelfMonitoringModule` — when it is not
// explicitly enabled the controller is not registered at all and the route
// simply DOES NOT EXIST (404). That is a materially stronger posture than
// mounting it and relying on a guard: there is no handler to reach and no
// guard to get wrong.
//
// TWO conditions gate registration, both required:
//   1. `DEV_SERVICE_LOGIN_ENABLED=true` — the documented on-switch.
//   2. Not "real production" — belt-and-suspenders on top of (1), so a flag
//      left on by mistake still cannot reach production.
// `DEV_SERVICE_LOGIN_ENABLED=false` (the default) is also the emergency stop.
//
// Issue #943 — (2) used to be a bare `NODE_ENV !== 'production'` check. Both
// AWS `dev` and AWS `prod` hardcode `NODE_ENV=production` (Node's own
// runtime-optimization mode, unrelated to Terraform's `dev`/`prod` deploy
// tier), so that check could never open on AWS `dev` — the one place this
// endpoint exists to be used. `DEPLOY_ENV` is Terraform's own tier signal,
// threaded through by `render-env.sh.tftpl`/`user_data.sh.tftpl`; when it is
// set (every AWS environment), it alone decides. Outside AWS (local dev, CI,
// unit tests) `DEPLOY_ENV` is unset, so this falls back to the original
// `NODE_ENV` check — an unset `DEPLOY_ENV` must never be read as "safe".
import { Module, type DynamicModule } from '@nestjs/common';
import { PasswordAuthModule } from './auth.module';
import { DevServiceLoginController } from './dev-service-login.controller';
import { DevServiceLoginGuard } from './dev-service-login.guard';

@Module({})
export class DevServiceLoginModule {
  static register(): DynamicModule {
    const deployEnv = process.env.DEPLOY_ENV;
    const isRealProduction =
      deployEnv !== undefined && deployEnv !== ''
        ? deployEnv === 'prod'
        : process.env.NODE_ENV === 'production';
    const enabled = process.env.DEV_SERVICE_LOGIN_ENABLED === 'true' && !isRealProduction;
    return {
      module: DevServiceLoginModule,
      // `PasswordAuthModule` exports `AuthService` so this reuses the exact
      // session-issuing path `/auth/login` and `/auth/register` already use —
      // no second, dev-only session format.
      imports: enabled ? [PasswordAuthModule] : [],
      controllers: enabled ? [DevServiceLoginController] : [],
      providers: enabled ? [DevServiceLoginGuard] : [],
    };
  }
}
