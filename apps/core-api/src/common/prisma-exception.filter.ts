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
    default:
      return undefined;
  }
}

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter extends BaseExceptionFilter {
  override catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost): void {
    super.catch(httpExceptionForPrisma(error) ?? error, host);
  }
}
