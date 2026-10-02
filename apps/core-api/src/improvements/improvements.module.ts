// improvements.module.ts: tracked recommendations from learning reviews
// (specs/20261002-second-brain-learning-cycle). `PrismaService` comes from the
// `@Global` PersistenceModule. Imports nothing else on purpose: OrgMemoryModule
// imports THIS module for the learning pass's upsert, so anything this module
// imported back from that side would close a cycle.
import { Module } from '@nestjs/common';
import { SessionAuthGuard } from '../onboarding/session-auth.guard';
import { ImprovementsController } from './improvements.controller';
import { ImprovementsService } from './improvements.service';

@Module({
  controllers: [ImprovementsController],
  providers: [ImprovementsService, SessionAuthGuard],
  exports: [ImprovementsService],
})
export class ImprovementsModule {}
