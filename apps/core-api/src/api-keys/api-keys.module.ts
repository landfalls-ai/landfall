// api-keys.module.ts — feature 102.
import { Module } from '@nestjs/common';
import { AuditModule } from '@landfall/observability';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';

@Module({
  imports: [AuditModule],
  controllers: [ApiKeysController],
  providers: [ApiKeysService],
})
export class ApiKeysModule {}
