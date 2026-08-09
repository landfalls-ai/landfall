// opsgenie-module-registration.spec.ts — task #391 (story #207, tasks.md T015).
//
// A structural assertion, and a deliberate one. `POST /triggers/opsgenie` is
// only reachable because `OpsgenieWebhookController` is listed in
// `TriggersModule`'s `controllers`, and the endpoint can only authenticate
// because its guard and link service are resolvable providers. Delete any of
// the three and NOTHING else in the unit suite notices: the controller's own
// spec constructs it directly, and the specs that would catch it end to end are
// the Testcontainers ones, which do not run on a pull request (they are
// `workflow_dispatch`-only). This file is therefore the only thing standing
// between an accidental de-registration and a silently dead public webhook.
//
// It reads Nest's own metadata rather than booting the module, so it needs no
// database, no container and no DI graph — the check costs milliseconds and
// still fails loudly for exactly the regression it is written for.

import 'reflect-metadata';
import { TriggersModule } from './triggers.module';
import { OpsgenieWebhookController } from './opsgenie-webhook.controller';
import { OpsgenieWebhookGuard } from './opsgenie-webhook.guard';
import { OpsgenieLinkService } from './opsgenie-link.service';
import { TriggerIngestController } from './triggers.controller';
import { PagerDutyWebhookController } from './pagerduty.controller';

/** Whatever Nest recorded under a `@Module()` key, as a plain array. */
function moduleMetadata(key: 'controllers' | 'providers' | 'imports'): unknown[] {
  return (Reflect.getMetadata(key, TriggersModule) ?? []) as unknown[];
}

describe('TriggersModule — Opsgenie registration (T015)', () => {
  it('registers the controller, so the route exists at all', () => {
    expect(moduleMetadata('controllers')).toContain(OpsgenieWebhookController);
  });

  it('registers the guard and the link service as providers', () => {
    const providers = moduleMetadata('providers');
    // Without the guard the endpoint cannot resolve a tenant, and Nest fails at
    // boot rather than serving it unauthenticated — but a boot failure in
    // production is still the wrong place to find this out.
    expect(providers).toContain(OpsgenieWebhookGuard);
    expect(providers).toContain(OpsgenieLinkService);
  });

  it('leaves the pre-existing registrations in place', () => {
    // T015 is additive by construction (its own acceptance criteria say so):
    // the Opsgenie surface must not have displaced a sibling trigger path.
    const controllers = moduleMetadata('controllers');
    expect(controllers).toContain(TriggerIngestController);
    expect(controllers).toContain(PagerDutyWebhookController);
  });

  it('keeps the DiagnosisModule cycle break a forwardRef', () => {
    // The module graph closes a cycle through DiagnosisModule, and the
    // `forwardRef` is what lets it resolve at all — CI has reported the
    // "module at index [2] is undefined" failure from losing it before. A
    // forwardRef appears in metadata as a thunk wrapper, never as the class.
    const imports = moduleMetadata('imports');
    const deferred = imports.filter(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { forwardRef?: unknown }).forwardRef === 'function',
    );
    expect(deferred).toHaveLength(1);
  });
});
