// instructions.module.ts — the organization's versioned instructions document
// (specs/20260921-101054-war-room-chat-context, FR-025, research.md R9).
// Imports AuditModule only (Prisma and Config are global): DiagnosisModule and
// EdgeModule both import THIS module, and both already sit inside module
// cycles (edge.module.ts's header), so this one must never import either.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { InstructionsController } from './instructions.controller';
import { InstructionsService } from './instructions.service';

@Module({
  imports: [AuditModule],
  controllers: [InstructionsController],
  providers: [InstructionsService, SessionAuthGuard],
  exports: [InstructionsService],
})
export class InstructionsModule {}
