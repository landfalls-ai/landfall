import {
  CallHandler,
  ExecutionContext,
  Injectable,
  LoggerService,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { createLogger } from '../logging/structured-logger';

/**
 * HTTP methods that mutate state and therefore require an audit record.
 */
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Append-only audit record. Mirrors the fields required by the audit store.
 */
export interface AuditRecord {
  actor: string;
  action: string;
  target: string;
  tenant: string;
  outcome: 'success' | 'failure';
  timestamp: string;
}

/**
 * Loosely-typed view of the incoming HTTP request. Kept local so the library
 * does not take a hard dependency on `express`/`fastify` typings.
 */
interface AuditableRequest {
  method?: string;
  originalUrl?: string;
  url?: string;
  user?: { id?: string; sub?: string; tenantId?: string };
  headers?: Record<string, string | string[] | undefined>;
  tenantId?: string;
}

/**
 * Interceptor that enforces "audit-by-default": every state-changing HTTP
 * request (POST/PUT/PATCH/DELETE) produces an {@link AuditRecord} describing
 * who did what to which target, under which tenant, and whether it succeeded.
 *
 * TODO (T020 / T081): Persist audit records to the append-only, hash-chained
 * audit store instead of only logging them. Each record must be linked to the
 * previous record's hash so the log is tamper-evident. Until that store exists,
 * records are emitted through the structured logger as a stop-gap.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger: LoggerService = createLogger(AuditInterceptor.name);

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<AuditableRequest>();
    const method = (request.method ?? '').toUpperCase();

    if (!STATE_CHANGING_METHODS.has(method)) {
      return next.handle();
    }

    const base = this.buildRecord(request, method);

    return next.handle().pipe(
      tap(() => this.emit({ ...base, outcome: 'success' })),
      catchError((err) => {
        this.emit({ ...base, outcome: 'failure' });
        throw err;
      }),
    );
  }

  private buildRecord(
    request: AuditableRequest,
    method: string,
  ): Omit<AuditRecord, 'outcome'> {
    const actor = request.user?.id ?? request.user?.sub ?? 'anonymous';
    const tenant =
      request.user?.tenantId ??
      request.tenantId ??
      this.headerValue(request, 'x-tenant-id') ??
      'unknown';
    const target = request.originalUrl ?? request.url ?? 'unknown';

    return {
      actor,
      action: method,
      target,
      tenant,
      timestamp: new Date().toISOString(),
    };
  }

  private headerValue(request: AuditableRequest, name: string): string | undefined {
    const raw = request.headers?.[name];
    return Array.isArray(raw) ? raw[0] : raw;
  }

  private emit(record: AuditRecord): void {
    // TODO(T020/T081): replace with a write to the hash-chained audit store.
    this.logger.log(record, 'audit');
  }
}
