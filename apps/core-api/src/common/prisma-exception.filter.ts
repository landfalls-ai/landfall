// prisma-exception.filter.ts — one mapping from Prisma request errors to HTTP.
//
// A unique-constraint violation or a missing row that reaches a handler
// unhandled used to surface as an opaque 500. Services that treat these as
// domain outcomes (retry on P2002, "already decided", and so on) still catch
// them first; this only answers for the ones nobody handled. Registered for
// HTTP entrypoints in bootstrap-entrypoint.ts (never for gateways or
// microservices, which `useGlobalFilters` does not reach).
import {
  ArgumentsHost,
  Catch,
  ConflictException,
  HttpException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@landfall/persistence';

/** The HTTP answer for a Prisma error code, or undefined to leave it a 500. */
export function httpExceptionForPrisma(
  error: Prisma.PrismaClientKnownRequestError,
): HttpException | undefined {
  switch (error.code) {
    // Unique constraint failed. The target columns are not echoed back: they
    // name schema internals.
    case 'P2002':
      return new ConflictException('A record with these values already exists');
    // A record required by the operation (update, delete, connect) was not found.
    case 'P2025':
      return new NotFoundException('Record not found');
    // Inconsistent column data: in practice a malformed uuid in a route
    // parameter (`/incidents/undefined/...`). The row cannot exist, so this is
    // a 404 like any other missing record, and the id format is not echoed.
    case 'P2023':
      return new NotFoundException('Record not found');
    default:
      return undefined;
  }
}

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  override catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost): void {
    const mapped = httpExceptionForPrisma(error);
    if (mapped) {
      // Still logged: an unhandled P2025 is as often a missing `withTenant`
      // (RLS matched nothing) as a genuinely absent row, and the client-side
      // 404/409 alone would hide that.
      this.logger.warn(`${error.code} answered ${mapped.getStatus()}: ${error.message}`, error.stack);
    }
    super.catch(mapped ?? error, host);
  }
}
