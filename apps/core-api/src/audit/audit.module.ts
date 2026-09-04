import { Module } from '@nestjs/common';
import { AuditModule as ObservabilityAuditModule } from '@landfall/observability';
import { AuditController } from './audit.controller';
import { AuditQueryService } from './audit-query.service';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { OnboardingModule } from '../onboarding/onboarding.module';

/**
 * Audit query module (US9/T082). Exposes the owner/admin-only, tenant-scoped
 * `GET /o/:slug/audit` endpoint. Imports the observability AuditModule for the
 * {@link AuditService} (used to record denied reads) and relies on the global
 * PersistenceModule + AppConfigModule for Prisma and the session guard.
 */
@Module({
  // Feature 20260904-091743: `MeService` resolves the session subject to the
  // `User.id` the membership check needs.
  imports: [ObservabilityAuditModule, OnboardingModule],
  controllers: [AuditController],
  providers: [AuditQueryService, SessionAuthGuard],
})
export class AuditModule {}
