// cli-handoff-sweep.service.spec.ts — feature 105 follow-up.
import type { AppConfigService } from '@landfall/config';
import { CliHandoffSweepService } from './cli-handoff-sweep.service';

function fakePrisma() {
  return {
    cliHandoffGrant: {
      deleteMany: jest.fn().mockResolvedValue({ count: 3 }),
    },
  } as any;
}

describe('CliHandoffSweepService', () => {
  it('deletes grants that are EITHER expired OR already consumed', async () => {
    const prisma = fakePrisma();
    const service = new CliHandoffSweepService({ runsBackgroundRole: () => true } as unknown as AppConfigService, prisma);

    await service.sweep();

    expect(prisma.cliHandoffGrant.deleteMany).toHaveBeenCalledTimes(1);
    const where = prisma.cliHandoffGrant.deleteMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([
      { expiresAt: { lte: expect.any(Date) } },
      { consumedAt: { not: null } },
    ]);
  });

  it('does not throw when nothing needs sweeping', async () => {
    const prisma = {
      cliHandoffGrant: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    } as any;
    const service = new CliHandoffSweepService({ runsBackgroundRole: () => true } as unknown as AppConfigService, prisma);

    await expect(service.sweep()).resolves.toBeUndefined();
  });
});
