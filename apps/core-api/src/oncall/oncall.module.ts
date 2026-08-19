// oncall.module.ts — on-call paging + Slack incident-channel mirror + on-call
// presence (feature 028). Event-sourced on the incident timeline (IncidentsModule);
// reads PagerDuty on-call + the egress posture via IntegrationsModule; drafts pages
// + channel updates through the feature-009 CommsModule egress gate; mints the
// dashboard link + agent-onboarding snippet via EdgeModule's EdgeShareService. No
// new deployable service, no new real-write capability enabled by default.
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { IncidentsModule } from '../incidents/incidents.module';
import { IntegrationsModule } from '../integrations/integrations.module';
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
import { EscalationConfigService } from './escalation-config.service';
import { EscalationApprovalService } from './escalation-approval.service';
import { EscalationSweepService } from './escalation-sweep.service';

@Module({
  // ScheduleModule.forRoot() (feature 056): importing it from more than one
  // module is the standard, documented-safe NestJS pattern for a @Global()
  // dynamic module — cli-handoff-sweep.service.ts and 5 other modules already
  // do this (research.md R1); it is not a new global here.
  imports: [IncidentsModule, IntegrationsModule, CommsModule, EdgeModule, ScheduleModule.forRoot()],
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
  ],
  // ChannelMirrorService subscribes to incident events at init and refreshes the
  // dedicated channel's status on a material change (loop-safe, gated, freezes on
  // close). It is driven by incident STATE, never by agent chatter.
  // EscalationSweepService (feature 056) is the periodic "notice silence" tick —
  // see that file's header for the full design.
  providers: [
    OnCallService,
    AckTicketService,
    ChannelMirrorService,
    SessionAuthGuard,
    EscalationConfigService,
    EscalationApprovalService,
    EscalationSweepService,
  ],
  exports: [OnCallService, EscalationConfigService, EscalationApprovalService],
})
export class OnCallModule {}
