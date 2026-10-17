// oncall.module.ts — on-call paging + Slack incident-channel mirror + on-call
// presence (feature 028). Event-sourced on the incident timeline (IncidentsModule);
// reads PagerDuty on-call + the egress posture via IntegrationsModule; drafts pages
// + channel updates through the feature-009 CommsModule egress gate; mints the
// dashboard link + agent-onboarding snippet via EdgeModule's EdgeShareService. No
// new deployable service, no new real-write capability enabled by default.
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { IntegrationsService } from '../integrations/integrations.service';
import { ONCALL_PROVIDER } from './oncall-provider.token';
import { CommsModule } from '../comms/comms.module';
import { EdgeModule } from '../edge/edge.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OnCallController } from './oncall.controller';
import { OnCallEgressController } from './oncall-egress.controller';
import { AckRedeemController } from './ack-redeem.controller';
import { EscalationConfigController } from './escalation-config.controller';
import { EscalationApprovalController } from './escalation-approval.controller';
import { OnCallService } from './oncall.service';
import { AckTicketService } from './ack-ticket.service';
import { ChannelMirrorService } from './channel-mirror.service';
import { OnCallHandoffSweepService } from './oncall-handoff-sweep.service';
import { EscalationConfigService } from './escalation-config.service';
import { EscalationApprovalService } from './escalation-approval.service';
import { EscalationSweepService } from './escalation-sweep.service';
import { ChatBridgeModule } from '../triggers/chat-bridge.module';
import { ChatBridgeController } from './chat-bridge.controller';
import { CatchUpService } from './catch-up.service';
import { CatchUpResolveListener } from './catch-up-resolve.listener';
import { AutoPageService } from './auto-page.service';
import { AutoPageListener } from './auto-page.listener';
import { MemberContactCoreModule } from '../member-contact/member-contact-core.module';

@Module({
  // ScheduleModule.forRoot() — needed by both story #213's (epic #193 P0-3)
  // handoff-record sweep and feature 056's escalation sweep. Importing it from
  // more than one module is the standard, documented-safe NestJS pattern for a
  // @Global() dynamic module (six other modules already do — research.md R1,
  // `cli-handoff-sweep.service.ts` records why); `OnCallModule` reuses it for
  // both sweeps rather than importing it twice.
  // ChatBridgeModule (Landfall Edge US8) provides the chat-channel → incident
  // index and its standing approval. Imported rather than provided locally so
  // this module and the inbound `SlackBridgeModule` resolve the SAME instance —
  // see that module's own header for why a second one is a second place a stale
  // approval can survive a re-point.
  // MemberContactCoreModule (specs/20261017-oncall-contact-details): the saved
  // contact order each page follows, resolved at send time.
  imports: [IncidentsModule, IntegrationsModule, CommsModule, EdgeModule, ChatBridgeModule, MemberContactCoreModule],
  // AckRedeemController is the ONE unguarded route in this module (feature 055):
  // the acknowledgement link in a paging DM, whose signed ticket is its own
  // credential. It is listed separately from the session-guarded controllers so
  // that stays visible rather than reading as an oversight.
  controllers: [
    OnCallController,
    OnCallEgressController,
    AckRedeemController,
    EscalationConfigController,
    EscalationApprovalController,
    // Landfall Edge US8: bind the chat bridge and grant/revoke its standing
    // approval — the one human decision that lets a bridged entry post without
    // a per-message click.
    ChatBridgeController,
  ],
  // ChannelMirrorService subscribes to incident events at init and refreshes the
  // dedicated channel's status on a material change (loop-safe, gated, freezes on
  // close). It is driven by incident STATE, never by agent chatter.
  // OnCallHandoffSweepService is the story #213 handoff-record sweep — see its
  // own header for why a timer, not an event, is the honest mechanism here.
  // EscalationSweepService (feature 056) is the periodic "notice silence" tick —
  // see that file's header for the full design.
  providers: [
    OnCallService,
    AckTicketService,
    ChannelMirrorService,
    SessionAuthGuard,
    OnCallHandoffSweepService,
    EscalationConfigService,
    EscalationApprovalService,
    EscalationSweepService,
    // specs/20261017-103618-handoff-brief: the catch-up view (late-join card,
    // handoff brief, resolve summary) and the reactor that posts the resolve
    // summary. The handoff sweep above calls CatchUpService on every tick.
    CatchUpService,
    CatchUpResolveListener,
    // specs/20261017-oncall-routing-autopage: routing rules and automatic
    // paging. The listener is the instant path (reactors role); the escalation
    // sweep runs the backstop and follows a routed chain.
    AutoPageService,
    AutoPageListener,
    // pluggable-core US4 (research.md R18): the PROCESS-LEVEL default
    // `OnCallProvider` (`ONCALL_PROVIDER` selector: `pagerduty` | `memory`).
    // Per-tenant callers do not inject this — they go through
    // `IntegrationsService.onCallReadPort(slug)`, where a tenant's own configured
    // provider wins and a missing one is a named error, never this default
    // silently. The binding exists so the port has one injectable process value.
    {
      provide: ONCALL_PROVIDER,
      useFactory: (integrations: IntegrationsService) => integrations.processDefaultOnCallProvider(),
      inject: [IntegrationsService],
    },
  ],
  exports: [OnCallService, EscalationConfigService, EscalationApprovalService, AutoPageService, ONCALL_PROVIDER],
})
export class OnCallModule {}
