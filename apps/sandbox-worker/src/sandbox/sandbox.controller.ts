// sandbox.controller.ts — minimal service surface for the sandbox worker.
// The primary driver of execution is core-api's dashboards module (US5, later),
// which calls SandboxService directly across the bus; this HTTP surface exposes
// engine status for health/introspection.
import { Controller, Get } from '@nestjs/common';
import { REQUIRED_EXPORTS, IMPORT_ALLOWLIST } from '@landfall/dashboard-engine';

@Controller('sandbox')
export class SandboxController {
  @Get('info')
  info() {
    return {
      engine: '@landfall/dashboard-engine',
      execution: 'server-side WASM, zero ambient authority',
      importAllowlist: [...IMPORT_ALLOWLIST],
      requiredExports: [...REQUIRED_EXPORTS],
    };
  }
}
