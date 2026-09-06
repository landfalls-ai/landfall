// worker-token.guard.ts — core-api → worker authentication (pluggable-core T059,
// research.md R13).
//
// `POST /sandbox/publish` and `POST /sandbox/render` accept compiled modules and
// run them; only core-api may call them. The caller presents
// `Authorization: Bearer <SANDBOX_WORKER_TOKEN>`, the same value core-api reads as
// `config.widgetExecutor.workerToken`. Comparison is constant-time over a digest
// of each side, so neither the token's length nor a partial match leaks through
// timing.
//
// FAIL CLOSED: an empty configured token means the routes are not open to anyone
// (403), never "no token configured, so let everything through". A worker whose
// operator forgot the variable must not become a public WASM runner.
//
// This token is the OPPOSITE direction from the per-render capability token in
// `capability-token-proxy.ts` (worker → core-api `widget-data`); that flow is
// untouched.
import { createHash, timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';

/** The subset of AppConfigService the guard reads; typed narrowly so a unit test
 * can hand it a plain object. */
export type WorkerTokenSource = Pick<AppConfigService, 'widgetExecutor'>;

export function bearerFrom(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  return match ? match[1].trim() : undefined;
}

/** Constant-time equality over sha256 digests (equal length by construction). */
export function tokensMatch(presented: string, expected: string): boolean {
  if (!presented || !expected) return false;
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

@Injectable()
export class WorkerTokenGuard implements CanActivate {
  constructor(@Inject(AppConfigService) private readonly config: WorkerTokenSource) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.widgetExecutor.workerToken;
    if (!expected) {
      throw new ForbiddenException('sandbox worker token is not configured; publish/render are closed');
    }
    const req = context.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const presented = bearerFrom(req.headers['authorization']);
    if (!presented || !tokensMatch(presented, expected)) {
      throw new ForbiddenException('invalid sandbox worker token');
    }
    return true;
  }
}
