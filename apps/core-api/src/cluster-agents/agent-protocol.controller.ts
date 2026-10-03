// agent-protocol.controller.ts: `/agents/v1/*`, Landfall Agent Protocol v1
// (contracts/agent-protocol.md; task S4). Served by the `trigger-ingest` process in
// production (Caddy `handle /agents/*`), and mounted in core-api too so a single local
// process speaks it (the webhook routes' pattern: both processes keep the routes, routing
// decides who serves them).
//
// Every route is behind `AgentTokenGuard` (uniform 401). Status codes are the contract's:
// 200 for every success (a POST here is not a resource creation), 409 bound-elsewhere /
// not-registered, 410 gone, 426 agent-too-old, 400 for a body that is not the protocol.
import { Body, Controller, GoneException, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AgentTokenGuard, type AgentRequest } from './agent-token.guard';
import { AgentProtocolService, type PollAbort, type PollResponse, type RegisterResponse } from './agent-protocol.service';
import {
  DeregisterBodySchema,
  HeartbeatBodySchema,
  MatchesBodySchema,
  PollBodySchema,
  RegisterBodySchema,
  ResultBodySchema,
  type DeregisterBody,
  type HeartbeatBody,
  type MatchesBody,
  type PollBody,
  type RegisterBody,
  type ResultBody,
} from './agent-protocol.schemas';

/** A held poll stops waiting when the agent's connection goes away. */
function abortOf(req: AgentRequest & { on?: (event: string, handler: () => void) => void }): PollAbort {
  let aborted = false;
  const handlers: Array<() => void> = [];
  req.on?.('close', () => {
    aborted = true;
    for (const h of handlers.splice(0)) h();
  });
  return {
    get aborted() {
      return aborted;
    },
    onAbort(handler) {
      if (aborted) handler();
      else handlers.push(handler);
    },
  };
}

const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Controller('agents/v1')
@UseGuards(AgentTokenGuard)
export class AgentProtocolController {
  constructor(private readonly protocol: AgentProtocolService) {}

  @Post('register')
  @HttpCode(200)
  register(@Req() req: AgentRequest, @Body(new ZodValidationPipe(RegisterBodySchema)) body: RegisterBody): Promise<RegisterResponse> {
    return this.protocol.register(req.agent!, body);
  }

  @Post('heartbeat')
  @HttpCode(200)
  heartbeat(@Req() req: AgentRequest, @Body(new ZodValidationPipe(HeartbeatBodySchema)) body: HeartbeatBody): Promise<{ configVersion: number }> {
    return this.protocol.heartbeat(req.agent!, body);
  }

  @Post('poll')
  @HttpCode(200)
  poll(@Req() req: AgentRequest, @Body(new ZodValidationPipe(PollBodySchema)) body: PollBody): Promise<PollResponse> {
    return this.protocol.poll(req.agent!, body, abortOf(req));
  }

  @Post('matches')
  @HttpCode(200)
  matches(@Req() req: AgentRequest, @Body(new ZodValidationPipe(MatchesBodySchema)) body: MatchesBody) {
    return this.protocol.matches(req.agent!, body);
  }

  @Post('results/:jobId')
  @HttpCode(200)
  async result(
    @Req() req: AgentRequest,
    @Param('jobId') jobId: string,
    @Body(new ZodValidationPipe(ResultBodySchema)) body: ResultBody,
  ): Promise<{ ok: true }> {
    // A job id that is not a uuid names no job this server issued: gone, like any other.
    if (!JOB_ID.test(jobId)) throw new GoneException({ error: 'gone' });
    return this.protocol.result(req.agent!, jobId, body);
  }

  @Post('deregister')
  @HttpCode(200)
  deregister(@Req() req: AgentRequest, @Body(new ZodValidationPipe(DeregisterBodySchema)) body: DeregisterBody): Promise<{ ok: true }> {
    return this.protocol.deregister(req.agent!, body);
  }
}
