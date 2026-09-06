// sandbox.controller.ts — the sandbox worker's HTTP surface.
//
// Pluggable-core (T059, research.md R13): before this feature the worker exposed
// only `GET /sandbox/info` and nothing called it. core-api's
// `SandboxWorkerWidgetExecutor` (WIDGET_EXECUTOR=sandbox-worker) now drives it
// through two routes, both behind the shared bearer token:
//
//   POST /sandbox/publish   body: WidgetExecutorPublishBody { manifest, artifact(base64) }
//                           200 → { moduleId }
//                           422 → { error: 'rejected', message } (hash mismatch, forbidden
//                                  import, missing export, unbounded memory)
//   POST /sandbox/render    body: WidgetExecutorRenderBody (RenderRequest + capabilityToken?)
//                           200 → ExecutionResult
//                           404 → { error: 'not-found', moduleId } (never published here)
//
// `GET /sandbox/info` stays open, as it always was.
import { Body, Controller, Get, HttpCode, NotFoundException, Post, UnprocessableEntityException, UseGuards } from '@nestjs/common';
import {
  decodePublication,
  IMPORT_ALLOWLIST,
  REQUIRED_EXPORTS,
  WidgetExecutorNotFoundError,
  WidgetExecutorRejectedError,
  type ExecutionResult,
  type WidgetExecutorPublishBody,
  type WidgetExecutorPublishResponse,
  type WidgetExecutorRenderBody,
} from '@landfall/dashboard-engine';
import { SandboxService } from './sandbox.service';
import { WorkerTokenGuard } from './worker-token.guard';

@Controller('sandbox')
export class SandboxController {
  constructor(private readonly sandbox: SandboxService) {}

  @Get('info')
  info() {
    return {
      engine: '@landfall/dashboard-engine',
      execution: 'server-side WASM, zero ambient authority',
      importAllowlist: [...IMPORT_ALLOWLIST],
      requiredExports: [...REQUIRED_EXPORTS],
    };
  }

  @Post('publish')
  @HttpCode(200)
  @UseGuards(WorkerTokenGuard)
  async publish(@Body() body: WidgetExecutorPublishBody): Promise<WidgetExecutorPublishResponse> {
    if (!body || typeof body.artifact !== 'string' || !body.manifest || typeof body.manifest.moduleId !== 'string') {
      throw new UnprocessableEntityException({ error: 'rejected', message: 'publish body must carry { manifest, artifact }' });
    }
    try {
      return await this.sandbox.publish(decodePublication(body));
    } catch (e) {
      if (e instanceof WidgetExecutorRejectedError) {
        throw new UnprocessableEntityException({ error: 'rejected', message: e.message });
      }
      throw e;
    }
  }

  @Post('render')
  @HttpCode(200)
  @UseGuards(WorkerTokenGuard)
  async render(@Body() body: WidgetExecutorRenderBody): Promise<ExecutionResult> {
    if (!body || typeof body.moduleId !== 'string') {
      throw new UnprocessableEntityException({ error: 'rejected', message: 'render body must be a RenderRequest' });
    }
    const { capabilityToken, ...request } = body;
    try {
      return await this.sandbox.render(request, capabilityToken);
    } catch (e) {
      if (e instanceof WidgetExecutorNotFoundError) {
        throw new NotFoundException({ error: 'not-found', moduleId: e.moduleId });
      }
      throw e;
    }
  }
}
