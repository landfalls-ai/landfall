import { Controller, Get } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';

// Reference endpoint proving the foundations are wired (US1 / T029).
@Controller()
export class AppController {
  constructor(private readonly config: AppConfigService) {}

  @Get()
  info() {
    return {
      service: 'core-api',
      status: 'ok',
      env: this.config.nodeEnv,
    };
  }
}
