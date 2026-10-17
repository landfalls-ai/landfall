// native-oncall.module.ts — Landfall's own on-call: the admin and member routes
// for schedules, layers, overrides, escalation policies and the on-call source
// (specs/20261017-130858-native-oncall).
//
// The on-call PROVIDER (`native-oncall-provider.ts`) is deliberately not
// provided here: `IntegrationsService` builds it over its own PrismaService,
// since it needs persistence only. This module imports IntegrationsModule (for
// the source panel's "derived" provider name), so the reverse import would be a
// cycle; there is none.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { IntegrationsModule } from '../integrations/integrations.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { NativeOnCallController } from './native-oncall.controller';
import { NativeOnCallService } from './native-oncall.service';
import { RoutingRulesService } from './routing-rules.service';

@Module({
  imports: [AuditModule, IntegrationsModule, OnboardingModule],
  controllers: [NativeOnCallController],
  providers: [NativeOnCallService, RoutingRulesService, SessionAuthGuard],
  exports: [NativeOnCallService, RoutingRulesService],
})
export class NativeOnCallModule {
  constructor() {
    // Review #9: time zones are validated against this list; a runtime without
    // it would accept no zone at all, so refuse to start rather than refuse
    // every schedule.
    if (typeof (Intl as unknown as { supportedValuesOf?: unknown }).supportedValuesOf !== 'function') {
      throw new Error('native on-call needs Intl.supportedValuesOf (Node 18 or later)');
    }
  }
}
