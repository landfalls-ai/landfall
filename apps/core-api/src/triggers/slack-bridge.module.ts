// slack-bridge.module.ts — registers the INBOUND chat-bridge route (Landfall
// Edge US8, T197).
//
// ⚠️ WHY THIS IS NOT IN `TriggersModule`, WHERE ITS FILES SIT. The other four
// public webhook routes open INCIDENTS; this one casts a VOTE, so it needs
// `ProposalsService`, which `EdgeModule` provides. Putting the controller in
// `TriggersModule` would make `TriggersModule` import `EdgeModule` — and
// `TriggersModule` is also the whole of the `trigger-ingest` service's public
// surface (`ingest-app.module.ts`). That process would then instantiate
// `EdgeModule`: a second `RoomStateService` against Redis, a second
// `ProvisionalSweepService` timer, `ScheduleModule.forRoot()` — a real
// behavioral change to a DIFFERENT deployed service, taken as a side effect of
// adding a route to this one.
//
// So the route lives on core-api only, and `deploy/aws/.../Caddyfile.tftpl`
// says so EXPLICITLY (`handle /triggers/slack/*` → core-api:3001) rather than
// letting it fall through to the default handler by luck. The comment there
// carries this reason, because "why is one /triggers path routed differently"
// is exactly the question a future reader will have while editing that file.
//
// This is not "a new subsystem" in the sense T197 forbids: the guard, the body
// cap, the audit aggregation and the external-ref index are all the existing
// triggers pattern, in the existing directory. What differs is only which
// process mounts them.

import { Module, forwardRef } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { EdgeModule } from '../edge/edge.module';
import { IncidentsModule } from '../incidents/incidents.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ChatBridgeModule } from './chat-bridge.module';
import { SlackIdentityService } from './slack-identity.service';
import { SlackInteractivityController } from './slack-interactivity.controller';
import { SlackSignatureGuard } from './slack-signature.guard';
import { SlackWebhookSecrets } from './slack-secrets';
import { WebhookRejectionAudit } from './webhook-rejection-audit';

@Module({
  // `forwardRef` on EdgeModule: EdgeModule → TriggersModule → DiagnosisModule →
  // VettingModule → EdgeModule is an existing INDIRECT cycle (see EdgeModule's
  // own comment), and importing EdgeModule from a second place inside the same
  // graph is enough to hit it. Unit tests never build the graph, so only the
  // integration suite catches this.
  imports: [
    forwardRef(() => EdgeModule),
    IncidentsModule,
    // For CONFIG_STORE alone: the Slack signing secret is an ordinary
    // per-tenant integration secret, held by feature 041's SecretsBackend like
    // every other credential rather than in a store of this feature's own —
    // the same reason `TriggersModule` imports it for PagerDuty's.
    IntegrationsModule,
    ChatBridgeModule,
    AuditModule,
  ],
  controllers: [SlackInteractivityController],
  providers: [
    SlackSignatureGuard,
    SlackWebhookSecrets,
    SlackIdentityService,
    // Provided here rather than imported from TriggersModule (which does not
    // export it). RECORDED CONSEQUENCE, since a second instance is never free:
    // `WebhookRejectionAudit` holds a per-(ip, reason) aggregation map, so this
    // route's refusals aggregate in their OWN buckets rather than sharing the
    // other providers'. That is correct here — the buckets are keyed by source
    // label anyway, so sharing them would only couple two routes' flush windows
    // — and the write-amplification brake the class exists for is per-instance,
    // not global.
    WebhookRejectionAudit,
  ],
})
export class SlackBridgeModule {}
