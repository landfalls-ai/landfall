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
import { OnCallService } from './oncall.service';
import { AckTicketService } from './ack-ticket.service';
import { ChannelMirrorService } from './channel-mirror.service';
import { OnCallHandoffSweepService } from './oncall-handoff-sweep.service';

@Module({
  // ScheduleModule.forRoot() — story #213 (epic #193 P0-3): the durable half of
  // handoff awareness needs `@Cron`. Importing it from more than one module is
  // the standard, documented-safe NestJS pattern for a @Global() dynamic module
  // (six other modules already do — `cli-handoff-sweep.service.ts` records why);
  // `OnCallModule` is the seventh.
  imports: [IncidentsModule, IntegrationsModule, CommsModule, EdgeModule, ScheduleModule.forRoot()],
  // AckRedeemController is the ONE unguarded route in this module (feature 055):
  // the acknowledgement link in a paging DM, whose signed ticket is its own
  // credential. It is listed separately from the session-guarded controllers so
  // that stays visible rather than reading as an oversight.
  controllers: [OnCallController, OnCallEgressController, AckRedeemController],
  // ChannelMirrorService subscribes to incident events at init and refreshes the
  // dedicated channel's status on a material change (loop-safe, gated, freezes on
  // close). It is driven by incident STATE, never by agent chatter.
  // OnCallHandoffSweepService is the story #213 handoff-record sweep — see its
  // own header for why a timer, not an event, is the honest mechanism here.
  providers: [OnCallService, AckTicketService, ChannelMirrorService, SessionAuthGuard, OnCallHandoffSweepService],
  exports: [OnCallService],
})
export class OnCallModule {}
