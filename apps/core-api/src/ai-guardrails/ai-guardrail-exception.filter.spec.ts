import type { ArgumentsHost } from '@nestjs/common';
import { AiGuardrailException } from './ai-guardrail.exception';
import { AiGuardrailExceptionFilter } from './ai-guardrail-exception.filter';

function host(type: string) {
  const headers: Record<string, string> = {};
  let status = 0;
  let body: unknown;
  const response = {
    setHeader: (n: string, v: string) => void (headers[n] = v),
    status: (c: number) => ((status = c), { json: (b: unknown) => void (body = b) }),
  };
  return { headers, get status() { return status; }, get body() { return body; }, host: { getType: () => type, switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost };
}

describe('AiGuardrailExceptionFilter (Retry-After on refusals)', () => {
  it('sets Retry-After from the refusal and keeps status and body', () => {
    const h = host('http');
    new AiGuardrailExceptionFilter().catch(
      new AiGuardrailException({ ok: false, code: 'incident_cooldown', status: 429, message: 'Wait 20 seconds.', retryAfterSeconds: 19.2 }),
      h.host,
    );
    expect(h.headers['Retry-After']).toBe('20'); // rounded up, never a fraction
    expect(h.status).toBe(429);
    expect(h.body).toMatchObject({ statusCode: 429, error: 'ai_guardrail', code: 'incident_cooldown', message: 'Wait 20 seconds.', retryAfterSeconds: 19.2 });
  });

  it('sets no header when the refusal has no retry hint (a permanent limit, an unverified email)', () => {
    const h = host('http');
    new AiGuardrailExceptionFilter().catch(new AiGuardrailException({ ok: false, code: 'email_not_verified', status: 403, message: 'Confirm your email.' }), h.host);
    expect(h.headers['Retry-After']).toBeUndefined();
    expect(h.status).toBe(403);
  });

  it('leaves a non HTTP transport alone', () => {
    const e = new AiGuardrailException({ ok: false, code: 'ai_disabled', status: 503, message: 'x' });
    expect(() => new AiGuardrailExceptionFilter().catch(e, host('ws').host)).toThrow(e);
  });
});
