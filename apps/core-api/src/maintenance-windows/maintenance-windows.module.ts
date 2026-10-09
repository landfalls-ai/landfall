// maintenance-windows.module.ts — specs/20260910-222116-maintenance-suppression-windows (epic
// #201, story #230). A sibling module, not folded into `TriggersModule` (research.md R4) — its
// CRUD surface, two new tables, and schedule-evaluation logic have no reason to live inside the
// trigger-gateway module's own file set. Imported by BOTH `TriggersModule` and
// `SelfMonitoringModule` (M3) for `MaintenanceWindowsService` injection; NestJS resolves a
// non-`@Global()` module imported by two sibling parents to a single shared instance, so this
// costs no duplicate service instance and no duplicate route registration.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { MaintenanceWindowsController } from './maintenance-windows.controller';
import { SuppressedTriggersController } from './suppressed-triggers.controller';
import { MaintenanceWindowsService } from './maintenance-windows.service';

@Module({
  imports: [AuditModule],
  controllers: [MaintenanceWindowsController, SuppressedTriggersController],
  providers: [MaintenanceWindowsService, SessionAuthGuard],
  exports: [MaintenanceWindowsService],
})
export class MaintenanceWindowsModule {}
