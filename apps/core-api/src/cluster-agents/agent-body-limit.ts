// agent-body-limit.ts: the body caps for `/agents/v1/*` (contracts/agent-protocol.md).
//
// A result is a bounded, stripped Source Protocol `RawResult`: at most 4 MiB, and the agent
// enforces its own caps well below that. Every other call (register, heartbeat, poll,
// matches, deregister) carries counts and identifiers only, so 64 KiB is generous. Both
// parsers are registered before the permissive global one in core-api's `main.ts` and in
// `trigger-ingest.main.ts`, so the first matching parser wins (the webhook routes' pattern).
import type { IncomingMessage } from 'node:http';
import { jsonWebhookRequestMatcher } from '../triggers/webhook-body-limit';

export const AGENT_RESULT_BODY_LIMIT = '4mb';
export const AGENT_CALL_BODY_LIMIT = '64kb';

const AGENT_RESULT_PATH = /^\/agents\/v1\/results\/[^/?#]+\/?$/;
const AGENT_CALL_PATH = /^\/agents\/v1\/(?:register|heartbeat|poll|matches|deregister)\/?$/;

export const isAgentResultRequest: (request: IncomingMessage) => boolean = jsonWebhookRequestMatcher(AGENT_RESULT_PATH);
export const isAgentCallRequest: (request: IncomingMessage) => boolean = jsonWebhookRequestMatcher(AGENT_CALL_PATH);

/** Registers both parsers on an app; call before the permissive global parser. */
export function registerAgentBodyParsers(app: {
  useBodyParser(type: 'json', options: { limit: string; type: (req: IncomingMessage) => boolean }): unknown;
}): void {
  app.useBodyParser('json', { limit: AGENT_RESULT_BODY_LIMIT, type: isAgentResultRequest });
  app.useBodyParser('json', { limit: AGENT_CALL_BODY_LIMIT, type: isAgentCallRequest });
}
