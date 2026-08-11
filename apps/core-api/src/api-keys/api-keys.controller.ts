// api-keys.controller.ts — feature 103, T017/T026. contracts/api-keys.md.
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CreateApiKeySchema, type CreateApiKey } from '@landfall/contracts';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ApiKeysService } from './api-keys.service';

@Controller('me/api-keys')
@UseGuards(SessionAuthGuard)
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @Post()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async create(
    @Body(new ZodValidationPipe(CreateApiKeySchema)) body: CreateApiKey,
    @Req() req: SessionRequest,
  ) {
    return this.apiKeys.create(req.user!.sub, body.orgSlug, body.name);
  }

  @Get()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async list(@Query('orgSlug') orgSlug: string, @Req() req: SessionRequest) {
    return { keys: await this.apiKeys.list(req.user!.sub, orgSlug) };
  }

  @Delete(':id')
  @HttpCode(204)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async revoke(
    @Param('id') id: string,
    @Query('orgSlug') orgSlug: string,
    @Req() req: SessionRequest,
  ): Promise<void> {
    await this.apiKeys.revoke(req.user!.sub, orgSlug, id);
  }
}
