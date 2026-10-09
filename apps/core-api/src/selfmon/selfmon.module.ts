// selfmon.module.ts — feature 040, DEFAULT-OFF and config-gated (T023).
//
// This module adds a PUBLIC, unauthenticated-by-URL, INCIDENT-CREATING endpoint,
// so it follows `McpGatewayModule.register()`'s pattern exactly: when
// `SELFMON_ENABLED` is not 'true' the controller is not registered at all and
// the route simply DOES NOT EXIST (404). That is a materially stronger posture
// than mounting it and returning 403 — there is no handler to reach, no body to
// parse, and no guard to get wrong.
//
// `SELFMON_ENABLED=false` is also the documented EMERGENCY STOP (quickstart.md
// §7): if self-monitoring starts producing junk mid-incident, flip one SSM value
// and redeploy. Do not edit the allow-list under pressure.

import { Module, type DynamicModule } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { fetchCertificate } from '@landfall/self-monitoring';
import { validatedFlag } from '@landfall/config';
import { IncidentsModule } from '../incidents/incidents.module';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { SelfMonController } from './selfmon.controller';
import { SelfMonService } from './selfmon.service';
import { SelfMonReconcileService } from './selfmon-reconcile.service';
import { SelfMonRejectionAudit } from './rejection-audit';
import { SnsSignatureGuard, SELFMON_CERT_FETCHER } from './sns-signature.guard';
// specs/20260910-222116-maintenance-suppression-windows (epic #201, M3): SelfMonService creates
// incidents directly (never through TriggersService.ingest()), so it needs its own
// MaintenanceWindowsService injection to get the same suppression coverage (research.md R2b/R4).
import { MaintenanceWindowsModule } from '../maintenance-windows/maintenance-windows.module';

@Module({})
export class SelfMonitoringModule {
  static register(): DynamicModule {
    // Hardening pass (issue #166): schema-validated read, not raw process.env.
    const enabled = validatedFlag('SELFMON_ENABLED');
    return {
      module: SelfMonitoringModule,
      imports: enabled
        ? [IncidentsModule, AuditModule, MaintenanceWindowsModule]
        : [],
      controllers: enabled ? [SelfMonController] : [],
      providers: enabled
        ? [
            // The REAL HTTPS certificate transport. Bound as a provider so an
            // integration test can swap the transport without any production
            // code path that skips verification (see SELFMON_CERT_FETCHER).
            { provide: SELFMON_CERT_FETCHER, useValue: fetchCertificate },
            SelfMonService,
            SelfMonReconcileService,
            SelfMonRejectionAudit,
            SnsSignatureGuard,
            SessionAuthGuard,
          ]
        : [],
    };
  }
}
