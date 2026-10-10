import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { AiGuardrailException } from './ai-guardrail.exception';

/**
 * Sends a refused call as the JSON body the exception already carries, plus a `Retry-After` header when the
 * refusal knows how long to wait (a rolling window, a cooldown, the global daily cap). An HttpException
 * cannot set a header itself, which is why this filter exists. Only HTTP is handled: any other transport
 * gets the exception unchanged, as before.
 */
@Catch(AiGuardrailException)
export class AiGuardrailExceptionFilter implements ExceptionFilter<AiGuardrailException> {
  catch(exception: AiGuardrailException, host: ArgumentsHost): void {
    if (host.getType() !== 'http') throw exception;
    const response = host.switchToHttp().getResponse<{ setHeader(name: string, value: string): void; status(code: number): { json(body: unknown): void } }>();
    const retryAfter = exception.refusal.retryAfterSeconds;
    if (retryAfter !== undefined && retryAfter > 0) response.setHeader('Retry-After', String(Math.ceil(retryAfter)));
    response.status(exception.getStatus()).json(exception.getResponse());
  }
}
