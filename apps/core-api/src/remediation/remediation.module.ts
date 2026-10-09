// remediation.module.ts — remediation suggestions (feature 007, suggest-only since
// 20260903-223324). No executor: Landfall never approves or runs a remediation.
//
// pluggable-core T109 (research R20): binds the one `REMEDIATION_ADAPTER` per
// process. By default that is the null adapter (no preview possible); the
// in-memory echo is selectable only through an explicit `REMEDIATION_ADAPTER=
// memory`, never in production — see resolve-remediation-adapter.ts for why
// this selector deliberately has no schema key. Nothing in the product calls
// the adapter yet; the port exists so a future spec can (Principle V).
import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { REMEDIATION_ADAPTER } from './remediation-adapter.token';
import { RemediationController } from './remediation.controller';
import { RemediationService } from './remediation.service';
import { resolveRemediationAdapter } from './resolve-remediation-adapter';

@Module({
  imports: [IncidentsModule],
  controllers: [RemediationController],
  providers: [
    RemediationService,
    SessionAuthGuard,
    { provide: REMEDIATION_ADAPTER, useFactory: () => resolveRemediationAdapter() },
  ],
  exports: [RemediationService, REMEDIATION_ADAPTER],
})
export class RemediationModule {}
