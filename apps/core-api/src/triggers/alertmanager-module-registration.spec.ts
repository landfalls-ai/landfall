// alertmanager-module-registration.spec.ts — 20260824-otel-collector (T048, US3). Mirrors
// opsgenie-module-registration.spec.ts exactly: `POST /triggers/alertmanager` is only reachable
// because `AlertmanagerWebhookController` is listed in `TriggersModule`'s `controllers`, and can
// only authenticate because its guard is a resolvable provider. Nothing else in the unit suite
// notices a de-registration — the controller's own spec constructs it directly — so this file is
// what stands between an accidental removal and a silently dead public webhook.

import 'reflect-metadata';
import { TriggersModule } from './triggers.module';
import { AlertmanagerWebhookController } from './alertmanager-webhook.controller';
import { AlertmanagerWebhookGuard } from './alertmanager-webhook.guard';
import { OpsgenieWebhookController } from './opsgenie-webhook.controller';
import { TriggerIngestController } from './triggers.controller';
import { PagerDutyWebhookController } from './pagerduty.controller';

function moduleMetadata(key: 'controllers' | 'providers' | 'imports'): unknown[] {
  return (Reflect.getMetadata(key, TriggersModule) ?? []) as unknown[];
}

describe('TriggersModule — Alertmanager registration', () => {
  it('registers the controller, so the route exists at all', () => {
    expect(moduleMetadata('controllers')).toContain(AlertmanagerWebhookController);
  });

  it('registers the guard as a provider', () => {
    // Without the guard the endpoint cannot resolve a tenant, and Nest fails at boot rather than
    // serving it unauthenticated — but a boot failure in production is still the wrong place to
    // find this out.
    expect(moduleMetadata('providers')).toContain(AlertmanagerWebhookGuard);
  });

  it('leaves the pre-existing registrations in place — additive, not a displacement', () => {
    const controllers = moduleMetadata('controllers');
    expect(controllers).toContain(TriggerIngestController);
    expect(controllers).toContain(PagerDutyWebhookController);
    expect(controllers).toContain(OpsgenieWebhookController);
  });
});
