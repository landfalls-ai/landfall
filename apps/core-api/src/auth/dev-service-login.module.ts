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
//   2. `NODE_ENV !== 'production'` — belt-and-suspenders on top of (1), so a
//      flag left on by mistake still cannot reach production.
// `DEV_SERVICE_LOGIN_ENABLED=false` (the default) is also the emergency stop.

import { Module, type DynamicModule } from '@nestjs/common';
import { PasswordAuthModule } from './auth.module';
import { DevServiceLoginController } from './dev-service-login.controller';
import { DevServiceLoginGuard } from './dev-service-login.guard';

@Module({})
export class DevServiceLoginModule {
  static register(): DynamicModule {
    const enabled =
      process.env.DEV_SERVICE_LOGIN_ENABLED === 'true' && process.env.NODE_ENV !== 'production';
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
