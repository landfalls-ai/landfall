// ai-guardrail.exception.ts: a refused model call, as an HTTP error a person can read.
//
// The status is the refusal's own: 429 for a limit, 403 for an unverified email or an organization
// whose AI is switched off, 503 for the global kill switch. The body names the code so a client can
// tell a limit from a switch, and carries the message a person should see.
//
// A call site that is not an HTTP request (the queue consumer, the learning pass, the chat reactor)
// catches this class and decides what to do instead of letting it escape; see plan.md.
import { HttpException } from '@nestjs/common';
import type { Refusal } from '@landfall/ai-guardrails';

export class AiGuardrailException extends HttpException {
  constructor(readonly refusal: Refusal) {
    super(
      {
        statusCode: refusal.status,
        error: 'ai_guardrail',
        code: refusal.code,
        message: refusal.message,
        ...(refusal.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: refusal.retryAfterSeconds }),
      },
      refusal.status,
    );
  }
}
