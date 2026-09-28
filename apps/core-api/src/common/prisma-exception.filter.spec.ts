import { ConflictException, NotFoundException, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@landfall/persistence';
import { httpExceptionForPrisma, PrismaExceptionFilter } from './prisma-exception.filter';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('boom', { code, clientVersion: 'test' });

describe('httpExceptionForPrisma', () => {
  it('maps a unique-constraint violation to 409 without naming the columns', () => {
    const mapped = httpExceptionForPrisma(prismaError('P2002'));
    expect(mapped).toBeInstanceOf(ConflictException);
    expect(JSON.stringify(mapped!.getResponse())).not.toContain('boom');
  });

  it('maps a missing required record to 404', () => {
    expect(httpExceptionForPrisma(prismaError('P2025'))).toBeInstanceOf(NotFoundException);
  });

  it('answers a malformed uuid (P2023) with 404, not 500', () => {
    expect(httpExceptionForPrisma(prismaError('P2023'))).toBeInstanceOf(NotFoundException);
  });

  it('leaves every other code alone (still a 500)', () => {
    expect(httpExceptionForPrisma(prismaError('P2034'))).toBeUndefined();
  });
});

describe('PrismaExceptionFilter', () => {
  it('hands the mapped exception, or the original error, to the base filter', () => {
    const base = jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined);
    const filter = new PrismaExceptionFilter();
    const host = {} as ArgumentsHost;

    filter.catch(prismaError('P2002'), host);
    expect(base.mock.calls[0]![0]).toBeInstanceOf(ConflictException);

    const other = prismaError('P2034');
    filter.catch(other, host);
    expect(base.mock.calls[1]![0]).toBe(other);
    base.mockRestore();
  });
});
